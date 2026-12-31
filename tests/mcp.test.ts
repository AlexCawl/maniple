import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import manifest from "#plugin" with { type: "json" };
import { Client, ProtocolErrorCode } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { discoverWorkflows, workflowDirectory } from "../src/mcp/discovery.ts";

const entry = join(import.meta.dirname, "../src/mcp/stdio.ts");
const sdk = new URL("../src/index.ts", import.meta.url).href;

function project() {
  const dir = mkdtempDisposableSync(join(tmpdir(), "maniple mcp "));
  const cwd = dir.path;
  const directory = workflowDirectory(cwd);
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  return {
    cwd,
    directory,
    write(file: string, source: string) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, file),
        `import { workflow, z } from "${sdk}";\n${source}`,
      );
    },
    [Symbol.dispose]: () => dir.remove(),
  };
}

async function connect(
  cwd: string,
  options: { args?: string[]; env?: Record<string, string> } = {},
) {
  const client = new Client({ name: "maniple-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, ...(options.args ?? [])],
    env: options.env,
    cwd,
    stderr: "pipe",
  });
  let diagnostics = "";
  transport.stderr?.on("data", (chunk) => {
    diagnostics += chunk;
  });
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.version, manifest.version);

  async function call(
    name: string,
    args?: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    const result = await client.callTool(
      { name, arguments: args },
      { timeout: 3000, signal },
    );
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.deepEqual(result.content, [
      { type: "text", text: JSON.stringify(result.structuredContent) },
    ]);
    return result.structuredContent;
  }

  async function failure(name: string, args?: Record<string, unknown>) {
    const result = await client.callTool(
      { name, arguments: args },
      { timeout: 3000 },
    );
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [
      { type: "text", text: JSON.stringify(result.structuredContent) },
    ]);
    return z.strictObject({ error: z.string() }).parse(result.structuredContent)
      .error;
  }

  return {
    client,
    call,
    failure,
    get diagnostics() {
      return diagnostics;
    },
    [Symbol.asyncDispose]: () => client.close(),
  };
}

test("one stdio server lists both workflows with their original input schemas", async () => {
  using dir = project();
  dir.write(
    "b.ts",
    `
    export default workflow({
      name: "fix",
      description: "Fix an issue",
      input: z.strictObject({ number: z.number().int() }),
      run() { throw new Error("Unexpected execution") }
    });
  `,
  );
  dir.write(
    "a #review.ts",
    `
    console.log("Loading review");
    const name: string = "review";
    export default workflow({
      name,
      description: "Review changes",
      input: z.object({
        issue: z.string().describe("Issue key").transform(() => { throw new Error("Unexpected transform") }),
        strict: z.boolean().default(false),
      }),
      run() { throw new Error("Unexpected execution") }
    });
  `,
  );

  await using mcp = await connect(dir.cwd);
  const { client } = mcp;
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map(({ name, description }) => [name, description]),
    [
      ["review", "Review changes"],
      ["fix", "Fix an issue"],
    ],
  );
  const [review, fix] = tools.map((tool) => tool.inputSchema);
  assert.equal(review.type, "object");
  assert.deepEqual(review.required, ["issue"]);
  assert.deepEqual(review.properties, {
    issue: { type: "string", description: "Issue key" },
    strict: { type: "boolean", default: false },
  });
  assert.deepEqual(fix.required, ["number"]);
  assert.partialDeepStrictEqual(fix.properties, {
    number: { type: "integer" },
  });
  assert.equal(fix.additionalProperties, false);

  dir.write("new.ts", 'throw new Error("Unexpected reload");');
  assert.deepEqual((await client.listTools()).tools, tools);
  assert.equal(mcp.diagnostics.split("Loading review").length - 1, 1);
});

test("MCP delivers each workflow result on its original request", async () => {
  using dir = project();
  dir.write(
    "work.ts",
    `
    const gate = Promise.withResolvers<void>();
    export default workflow({
      name: "work",
      description: "Process an issue",
      input: z.object({ issue: z.string().transform(async value => Number(value)) }),
      async run({ issue }) {
        if (issue === 1) await gate.promise;
        if (issue === 3) {
          gate.resolve();
          return;
        }
        if (issue === 4) return [issue];
        return { next: issue + 1 };
      },
    });
  `,
  );
  await using mcp = await connect(dir.cwd);
  const first = mcp.call("work", { issue: "1" });
  assert.deepEqual(await mcp.call("work", { issue: "2" }), { next: 3 });
  assert.deepEqual(await mcp.call("work", { issue: "3" }), { result: null });
  assert.deepEqual(await first, { next: 2 });
  assert.deepEqual(await mcp.call("work", { issue: "4" }), { result: [4] });
});

test("validation, execution and non-JSON results fail only their own requests", async () => {
  using dir = project();
  dir.write(
    "check.ts",
    `
    let calls = 0;
    export default workflow({
      name: "check",
      description: "Check an issue",
      input: z.object({ issue: z.string() }),
      async run({ issue }) {
        calls++;
        if (issue === "broken") throw new Error("Review failed");
        if (issue === "non-error") throw Object.create(null);
        if (issue === "big") return { id: 1n };
        return calls;
      },
    });
  `,
  );
  await using mcp = await connect(dir.cwd);
  assert.match(await mcp.failure("check"), /issue/);
  assert.equal(
    await mcp.failure("check", { issue: "broken" }),
    "Review failed",
  );
  assert.equal(
    await mcp.failure("check", { issue: "non-error" }),
    "Workflow failed",
  );
  assert.equal(
    await mcp.failure("check", { issue: "big" }),
    "Workflow result must be a JSON value",
  );
  assert.deepEqual(await mcp.call("check", { issue: "valid" }), { result: 4 });
});

test("MCP keeps a timeout failure separate from a concurrent success", async () => {
  using dir = project();
  dir.write(
    "work.ts",
    `
    export default workflow({
      name: "work",
      description: "Handle a request",
      input: z.strictObject({ key: z.string() }),
      timeoutMs: 100,
      async run({ key }) {
        if (key === "slow") await new Promise(() => {});
        return key;
      },
    });
  `,
  );
  await using mcp = await connect(dir.cwd);
  const { tools } = await mcp.client.listTools();
  assert.deepEqual(tools[0].inputSchema.properties, {
    key: { type: "string" },
  });
  const slow = mcp.failure("work", { key: "slow" });
  assert.deepEqual(await mcp.call("work", { key: "fast" }), { result: "fast" });
  assert.equal(await slow, 'Workflow "work" timed out after 100 ms');
});

test("MCP cancellation stops one command and leaves its sibling run active", async (t) => {
  using dir = project();
  const command = `
    const { existsSync, writeFileSync } = require("node:fs");
    const key = process.argv[1];
    writeFileSync(key, String(process.pid));
    const timer = setInterval(() => {
      if (existsSync("release")) {
        clearInterval(timer);
        console.log(key);
      }
    }, 10);
    setTimeout(() => process.exit(1), 5000).unref();
  `;
  dir.write(
    "work.ts",
    `
    import { exec } from "${sdk}";
    import { writeFileSync } from "node:fs";
    export default workflow({
      name: "work",
      description: "Wait for release",
      input: z.object({ key: z.string() }),
      async run({ key }) {
        const { stdout } = await exec(process.execPath, ["-e", ${JSON.stringify(command)}, key])
          .catch(error => {
            writeFileSync(key + ".error", String(error.name));
            throw error;
          });
        writeFileSync(key + ".done", "");
        return stdout.trim();
      },
    });
  `,
  );
  await using mcp = await connect(dir.cwd);
  const controller = new AbortController();
  const first = mcp.call("work", { key: "first" }, controller.signal);
  const second = mcp.call("work", { key: "second" });
  const pid = (key: string) => Number(readFileSync(join(dir.cwd, key), "utf8"));
  await t.waitFor(() => {
    assert.ok(pid("first") > 0);
    assert.ok(pid("second") > 0);
  });

  controller.abort();
  await assert.rejects(first);
  await t.waitFor(() =>
    assert.throws(() => process.kill(pid("first"), 0), { code: "ESRCH" }),
  );
  await t.waitFor(() =>
    assert.equal(
      readFileSync(join(dir.cwd, "first.error"), "utf8"),
      "AbortError",
    ),
  );
  assert.equal(existsSync(join(dir.cwd, "first.done")), false);
  assert.equal(process.kill(pid("second"), 0), true);
  writeFileSync(join(dir.cwd, "release"), "");
  assert.deepEqual(await second, { result: "second" });
});

test("empty projects expose no tools and unknown calls are protocol errors", async () => {
  using dir = project();
  await using mcp = await connect(dir.cwd);
  const { client } = mcp;
  assert.deepEqual((await client.listTools()).tools, []);
  await assert.rejects(client.callTool({ name: "missing" }), {
    code: ProtocolErrorCode.InvalidParams,
  });
});

test(
  "MCP preserves the turn failure and subsequent cleanup error",
  { skip: process.platform === "win32" },
  async () => {
    using dir = project();
    dir.write(
      "errors.ts",
      `
    import { session } from "${sdk}";
    export default workflow({
      name: "errors", description: "Fail twice", input: z.object({ auto: z.boolean() }),
      async run({auto}) {
        if (auto) {
          const worker = await session();
          return worker.run("failed");
        }
        await using worker = await session();
        return await worker.run("failed");
      },
    });
  `,
    );
    writeFileSync(
      join(dir.cwd, "codex"),
      '#!/bin/sh\nexec "$NODE" "$FIXTURE" "$LOG" reject-close "$@"\n',
      { mode: 0o755 },
    );
    await using mcp = await connect(dir.cwd, {
      env: {
        PATH: dir.cwd,
        NODE: process.execPath,
        FIXTURE: join(import.meta.dirname, "fixtures", "codex-server.ts"),
        LOG: join(dir.cwd, "messages.jsonl"),
      },
    });
    for (const auto of [true, false]) {
      const message = await mcp.failure("errors", { auto });
      assert.match(
        message,
        /^Model unavailable\nCleanup failed: .*Close failed/,
      );
    }
  },
);

test(
  "manual and plugin servers leave agent and session permissions to Codex",
  { skip: process.platform === "win32" },
  async () => {
    using dir = project();
    dir.write(
      "review.ts",
      `
      import { agent, session } from "${sdk}";
      export default workflow({
        name: "review", description: "Review", input: z.object({}),
        async run() {
          await using worker = await session();
          return agent(await worker.run("ok"));
        },
      });
    `,
    );
    writeFileSync(
      join(dir.cwd, "codex"),
      '#!/bin/sh\nexec "$NODE" "$FIXTURE" "$LOG" normal "$@"\n',
      { mode: 0o755 },
    );
    for (const args of [[], ["--codex-plugin"]]) {
      const path = join(dir.cwd, args.length ? "plugin.jsonl" : "manual.jsonl");
      await using mcp = await connect(dir.cwd, {
        args,
        env: {
          PATH: dir.cwd,
          NODE: process.execPath,
          FIXTURE: join(import.meta.dirname, "fixtures", "codex-server.ts"),
          LOG: path,
        },
      });
      assert.deepEqual(await mcp.call("review"), { result: "ok" });
      const log = readFileSync(path, "utf8");
      assert.equal(log.match(/"thread\/start"/g)?.length, 2);
      assert.doesNotMatch(log, /"sandbox"|"approvalPolicy"/);
    }
  },
);

test("missing and empty workflow directories yield an empty registry", async () => {
  using dir = project();
  assert.equal((await discoverWorkflows(dir.cwd)).size, 0);
  mkdirSync(dir.directory, { recursive: true });
  assert.equal((await discoverWorkflows(dir.cwd)).size, 0);
});

test("only direct TypeScript source files are discovered", async () => {
  using dir = project();
  const fail = 'throw new Error("Unexpected import");';
  dir.write("ignored.js", fail);
  dir.write("types.d.ts", fail);
  mkdirSync(join(dir.directory, "nested"));
  dir.write("nested/child.ts", fail);
  symlinkSync(
    join(dir.directory, "nested/child.ts"),
    join(dir.directory, "link.ts"),
  );
  assert.equal((await discoverWorkflows(dir.cwd)).size, 0);
});

test("a linked workflow directory cannot load another project's modules", async () => {
  using dir = project();
  using other = project();
  other.write("external.ts", 'throw new Error("Unexpected import");');
  mkdirSync(join(dir.cwd, ".agents"));
  symlinkSync(other.directory, dir.directory, "dir");
  await assert.rejects(discoverWorkflows(dir.cwd), /outside the project/);
});

test("the registry keeps the original callable under its declared name", async () => {
  using dir = project();
  dir.write(
    "file.ts",
    `
    export default workflow({
      name: "issue_key",
      description: "Format an issue number",
      input: z.object({ number: z.string().transform(Number) }),
      run: ({ number }) => number + 1,
    });
  `,
  );
  const workflows = await discoverWorkflows(dir.cwd);
  const issueKey = workflows.get("issue_key");
  assert.ok(issueKey);
  assert.equal(await issueKey({ number: "41" }), 42);
});

test("duplicate workflow names identify both source files", async () => {
  using dir = project();
  const source = `export default workflow({
    name: "review", description: "Review", input: z.object({}), run() {}
  });`;
  dir.write("second.ts", source);
  dir.write("first.ts", source);
  await assert.rejects(
    discoverWorkflows(dir.cwd),
    /Duplicate workflow "review".*first\.ts.*second\.ts/,
  );
});

test("invalid exports and metadata identify the offending file", async () => {
  for (const source of [
    "export const named = true;",
    "export default { meta: {} };",
    'export default workflow({ name: "bad name", description: "Test", input: z.object({}), run() {} });',
    'export default workflow({ name: "test", description: "Test", input: {}, run() {} });',
  ]) {
    using dir = project();
    dir.write("invalid.ts", source);
    await assert.rejects(discoverWorkflows(dir.cwd), /invalid\.ts/);
  }
});

test("a missing dependency fails discovery instead of returning an empty registry", async () => {
  using dir = project();
  dir.write("broken.ts", 'import "./missing.ts";');
  await assert.rejects(discoverWorkflows(dir.cwd), {
    code: "ERR_MODULE_NOT_FOUND",
  });
});

function assertStartupFails(cwd: string, message: RegExp) {
  const result = spawnSync(process.execPath, [entry], {
    cwd,
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, message);
}

test("the former control names can be used as ordinary workflows", async () => {
  for (const name of ["maniple_get_run", "maniple_cancel_run"]) {
    using dir = project();
    dir.write(
      "reserved.ts",
      `export default workflow({
      name: "${name}", description: "User tool", input: z.object({}), run: () => true
    });`,
    );
    await using mcp = await connect(dir.cwd);
    assert.deepEqual(await mcp.call(name), { result: true });
  }
});

test("the server rejects unsupported input schemas at startup", () => {
  for (const input of ["z.string()", "z.object({ date: z.date() })"]) {
    using dir = project();
    dir.write(
      "invalid.ts",
      `export default workflow({
      name: "invalid", description: "Invalid input", input: ${input}, run() {}
    });`,
    );
    assertStartupFails(dir.cwd, /MCP workflow "invalid".*object input/);
  }
});
