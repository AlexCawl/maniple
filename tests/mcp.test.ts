import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import manifest from "#plugin" with { type: "json" };
import {
  Client,
  ProtocolErrorCode,
  type ClientOptions,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { watchWorkflows } from "../src/mcp/catalog.ts";
import { discoverWorkflows, workflowDirectory } from "../src/mcp/discovery.ts";

const entry = join(import.meta.dirname, "../src/mcp/stdio.ts");
const sdk = new URL("../src/index.ts", import.meta.url).href;

function project() {
  const dir = mkdtempDisposableSync(join(tmpdir(), "maniple mcp "));
  const cwd = realpathSync(dir.path);
  const directory = workflowDirectory(cwd);
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  return {
    cwd,
    directory,
    discover: () => discoverWorkflows(cwd, cwd),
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
  options: {
    args?: string[];
    env?: Record<string, string>;
    client?: ClientOptions;
  } = {},
) {
  const client = new Client(
    { name: "maniple-test", version: "1.0.0" },
    options.client,
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, ...(options.args ?? [])],
    env: { HOME: cwd, USERPROFILE: cwd, ...options.env },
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
  for (const tool of tools) {
    assert.equal("outputSchema" in tool, false);
    assert.equal("title" in tool, false);
    assert.equal("annotations" in tool, false);
  }

  assert.deepEqual((await client.listTools()).tools, tools);
  assert.equal(mcp.diagnostics.split("Loading review").length - 1, 1);
});

test("published schemas match parsed objects and wrapped JSON results", async () => {
  using dir = project();
  dir.write(
    "issue.ts",
    `export default workflow({
      name: "issue", description: "Check an issue", input: z.object({ issue: z.string() }),
      output: z.object({ issue: z.string().min(1), done: z.boolean().default(false) }),
      run: ({ issue }) => ({ issue, ignored: true }),
    });`,
  );
  const wrapped = [
    [
      "array",
      'z.array(z.string().meta({ id: "Key" }))',
      '["A"]',
      { type: "array", items: { $ref: "#/$defs/Key" } },
      ["A"],
    ],
    [
      "number",
      "z.string().transform(Number).pipe(z.number())",
      '"42"',
      { type: "number" },
      42,
    ],
    ["empty", "z.null()", "null", { type: "null" }, null],
    [
      "missing",
      "z.string().optional()",
      "undefined",
      { type: ["string", "null"] },
      null,
    ],
  ] as const;
  for (const [name, output, value] of wrapped) {
    dir.write(
      `${name}.ts`,
      `export default workflow({
        name: "${name}", description: "Return a value", input: z.object({}),
        output: ${output}, run: () => ${value},
      });`,
    );
  }
  await using mcp = await connect(dir.cwd);
  const { tools } = await mcp.client.listTools();
  const schema = (name: string) =>
    tools.find((tool) => tool.name === name)?.outputSchema;
  assert.partialDeepStrictEqual(schema("issue"), {
    type: "object",
    required: ["issue", "done"],
    properties: { done: { type: "boolean", default: false } },
  });
  assert.deepEqual(await mcp.call("issue", { issue: "A" }), {
    issue: "A",
    done: false,
  });
  assert.match(await mcp.failure("issue", { issue: "" }), /issue/);
  assert.deepEqual(schema("array")?.$defs, { Key: { type: "string" } });
  for (const [name, , , field, result] of wrapped) {
    assert.partialDeepStrictEqual(schema(name), {
      type: "object",
      required: ["result"],
      properties: { result: field },
    });
    assert.deepEqual(await mcp.call(name), { result });
  }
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
  "manual and plugin servers preserve Codex approvals for a read-only hint",
  { skip: process.platform === "win32" },
  async () => {
    using dir = project();
    dir.write(
      "review.ts",
      `
      import { agent, session } from "${sdk}";
      export default workflow({
        name: "review", description: "Review", input: z.object({}),
        title: "Review changes", annotations: { readOnlyHint: true },
        async run() {
          await using worker = await session();
          return agent(await worker.run("ok"));
        },
      });
    `,
    );
    writeFileSync(
      join(dir.cwd, "codex"),
      '#!/bin/sh\nexec "$NODE" "$FIXTURE" "$LOG" commands "$@"\n',
      { mode: 0o755 },
    );
    for (const args of [[], ["--codex-plugin"]]) {
      const path = join(dir.cwd, args.length ? "plugin.jsonl" : "manual.jsonl");
      await using mcp = await connect(dir.cwd, {
        args,
        client: {
          capabilities: { elicitation: { form: {} } },
          versionNegotiation: {
            mode: args.length ? "legacy" : { pin: "2026-07-28" },
          },
        },
        env: {
          PATH: dir.cwd,
          NODE: process.execPath,
          FIXTURE: join(import.meta.dirname, "fixtures", "codex-server.ts"),
          LOG: path,
        },
      });
      const questions: string[] = [];
      assert.partialDeepStrictEqual((await mcp.client.listTools()).tools[0], {
        name: "review",
        title: "Review changes",
        annotations: { readOnlyHint: true },
      });
      mcp.client.setRequestHandler("elicitation/create", ({ params }) => {
        assert.equal(params.mode, "form");
        assert.deepEqual(params.requestedSchema.properties, {});
        questions.push(params.message);
        return { action: questions.length === 1 ? "accept" : "decline" };
      });
      assert.deepEqual(await mcp.call("review"), { result: "decline" });
      assert.equal(questions.length, 2);
      assert.match(questions[0], /npm run ok -- thread-1/);
      assert.match(questions[1], /npm run accept -- thread-2/);
      const log = readFileSync(path, "utf8");
      assert.equal(log.match(/"thread\/start"/g)?.length, 2);
      assert.doesNotMatch(log, /"sandbox"|"approvalPolicy"/);
    }
  },
);

test("missing and empty workflow directories yield an empty registry", async () => {
  using dir = project();
  assert.equal((await dir.discover()).workflows.size, 0);
  mkdirSync(dir.directory, { recursive: true });
  assert.equal((await dir.discover()).workflows.size, 0);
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
  assert.equal((await dir.discover()).workflows.size, 0);
});

test("a linked workflow directory cannot load another project's modules", async () => {
  using dir = project();
  using other = project();
  other.write("external.ts", 'throw new Error("Unexpected import");');
  mkdirSync(join(dir.cwd, ".agents"));
  symlinkSync(other.directory, dir.directory, "dir");
  await assert.rejects(dir.discover(), /outside the project/);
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
  const { workflows } = await dir.discover();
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
    dir.discover(),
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
    await assert.rejects(dir.discover(), /invalid\.ts/);
  }
});

test("discovery validates imported metadata even for hand-built callables", async () => {
  using dir = project();
  for (const field of [
    'title: " "',
    "annotations: { unknown: true }",
    "annotations: { openWorldHint: 1 }",
    "output: {}",
  ]) {
    dir.write(
      "invalid.ts",
      `export default Object.assign(async () => 1, {
        meta: { name: "invalid", description: "Test", input: z.object({}), ${field} },
      });`,
    );
    await assert.rejects(
      dir.discover(),
      new RegExp(`invalid\\.ts[\\s\\S]*${field.split(":")[0]}`),
    );
  }
});

test("a missing dependency fails discovery instead of returning an empty registry", async () => {
  using dir = project();
  dir.write("broken.ts", 'import "./missing.ts";');
  await assert.rejects(dir.discover(), {
    code: "ERR_MODULE_NOT_FOUND",
  });
});

function assertStartupFails(cwd: string, message: RegExp) {
  const result = spawnSync(process.execPath, [entry], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, HOME: cwd, USERPROFILE: cwd },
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

test("unsupported and ambiguous output schemas identify the workflow", async () => {
  using dir = project();
  const message = /MCP workflow "report".*output/;
  for (const output of [
    "z.unknown()",
    "z.object({}).nullable()",
    "z.object({}).optional()",
    "z.string().transform(Number)",
  ]) {
    dir.write(
      "invalid.ts",
      `export default workflow({
        name: "report", description: "Report an issue", input: z.object({}),
        output: ${output}, run() {},
      });`,
    );
    await assert.rejects(dir.discover(), message);
  }
  assertStartupFails(dir.cwd, message);
});

function tool(name: string, value: string) {
  return `export default workflow({
    name: "${name}", description: "${value}", input: z.object({}), run: () => "${value}",
  });`;
}

test("project names override user workflows without hiding invalid user files", async () => {
  using dir = project();
  using home = project();
  dir.write("b.ts", tool("second", "project"));
  dir.write("a.ts", tool("first", "project"));
  home.write("a.ts", tool("second", "user"));
  home.write("b.ts", tool("third", "user"));
  const catalog = await discoverWorkflows(dir.cwd, home.cwd);
  assert.deepEqual(
    catalog.tools.map(({ name }) => name),
    ["first", "second", "third"],
  );
  assert.equal(await catalog.workflows.get("second")?.({}), "project");
  home.write("c.ts", tool("second", "duplicate"));
  await assert.rejects(
    discoverWorkflows(dir.cwd, home.cwd),
    /Duplicate workflow "second".*a\.ts.*c\.ts/,
  );
  home.write("c.ts", tool("other", "valid"));
  home.write(
    "a.ts",
    tool("second", "user").replace("z.object({})", "z.string()"),
  );
  await assert.rejects(
    discoverWorkflows(dir.cwd, home.cwd),
    /MCP workflow "second"/,
  );
});

test("the user directory cannot link outside the user's home", async () => {
  using dir = project();
  using home = project();
  dir.write("file.ts", tool("inside", "project"));
  mkdirSync(join(home.cwd, ".agents"));
  symlinkSync(dir.directory, home.directory, "dir");
  await assert.rejects(
    discoverWorkflows(dir.cwd, home.cwd),
    /outside the user home/,
  );
});

test("a missing home does not block project workflows or later user discovery", async (t) => {
  using dir = project();
  using parent = project();
  const home = join(parent.cwd, "missing", "home");
  dir.write("one.ts", tool("one", "project"));
  await using catalog = await watchWorkflows(dir.cwd, undefined, home);
  assert.deepEqual([...catalog.workflows.keys()], ["one"]);
  assert.equal(existsSync(home), false);

  const directory = workflowDirectory(home);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "two.ts"),
    `import { workflow, z } from "maniple";\n${tool("two", "user")}`,
  );
  await t.waitFor(() =>
    assert.deepEqual([...catalog.workflows.keys()], ["one", "two"]),
  );
});

test("losing project trust clears both sources before importing any edits", async (t) => {
  using dir = project();
  using home = project();
  dir.write("one.ts", tool("one", "project"));
  home.write("two.ts", tool("two", "user"));
  let trusted = true;
  const checkTrust = async () => {
    if (!trusted) throw new Error("Profile unavailable");
    return true;
  };
  await using catalog = await watchWorkflows(dir.cwd, checkTrust, home.cwd);
  assert.deepEqual([...catalog.workflows.keys()], ["one", "two"]);
  trusted = false;
  const marker = join(dir.cwd, "imported");
  const sentinel = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "yes");`;
  dir.write("one.ts", sentinel + tool("one", "changed"));
  home.write("two.ts", sentinel + tool("two", "changed"));
  await t.waitFor(() => assert.deepEqual(catalog.tools, []));
  assert.equal(catalog.workflows.size, 0);
  assert.equal(existsSync(marker), false);
  trusted = true;
  home.write("two.ts", tool("two", "restored"));
  await t.waitFor(() => assert.equal(catalog.tools.length, 2));
  assert.equal(existsSync(marker), true);
});

const modern = { versionNegotiation: { mode: { pin: "2026-07-28" } } };

test("a modern client can refresh without subscribing and stop listening after updates", async (t) => {
  using dir = project();
  using home = project();
  await using mcp = await connect(dir.cwd, {
    env: { HOME: home.cwd, USERPROFILE: home.cwd },
    client: modern,
  });
  const { client } = mcp;
  assert.equal(client.getServerCapabilities()?.tools?.listChanged, true);
  let changes = 0;
  client.setNotificationHandler("notifications/tools/list_changed", () => {
    changes++;
  });
  assert.deepEqual((await client.listTools()).tools, []);

  home.write("shared.ts", tool("same", "user"));
  await t.waitFor(async () =>
    assert.equal((await client.listTools()).tools[0]?.description, "user"),
  );
  assert.deepEqual(await mcp.call("same"), { result: "user" });
  assert.equal(changes, 0);

  const subscription = await client.listen({ toolsListChanged: true });
  assert.equal(subscription.honoredFilter.toolsListChanged, true);
  dir.write("override.ts", tool("same", "project"));
  await t.waitFor(() => assert.equal(changes, 1));
  assert.equal((await client.listTools()).tools[0].description, "project");
  assert.deepEqual(await mcp.call("same"), { result: "project" });

  dir.write(
    "override.ts",
    `export default workflow({
    name: "same", description: "project", input: z.object({ value: z.number() }), run: ({ value }) => value,
  });`,
  );
  await t.waitFor(() => assert.equal(changes, 2));
  assert.deepEqual((await client.listTools()).tools[0].inputSchema.required, [
    "value",
  ]);
  assert.deepEqual(await mcp.call("same", { value: 17 }), { result: 17 });
  rmSync(join(dir.directory, "override.ts"));
  await t.waitFor(() => assert.equal(changes, 3));
  assert.deepEqual(await mcp.call("same"), { result: "user" });

  await subscription.close();
  home.write("shared.ts", tool("renamed", "new"));
  await t.waitFor(async () =>
    assert.equal((await client.listTools()).tools[0]?.name, "renamed"),
  );
  assert.deepEqual(await mcp.call("renamed"), { result: "new" });
  assert.equal(changes, 3);
});

test("legacy clients receive list changes and retain the whole last valid catalog after errors", async (t) => {
  using dir = project();
  dir.write("a.ts", tool("stable", "original"));
  dir.write("b.ts", tool("other", "valid"));
  await using mcp = await connect(dir.cwd);
  const { client } = mcp;
  assert.equal(client.getServerCapabilities()?.tools?.listChanged, true);
  let changes = 0;
  client.setNotificationHandler("notifications/tools/list_changed", () => {
    changes++;
  });
  const original = (await client.listTools()).tools;
  dir.write(
    "b.ts",
    tool("other", "invalid").replace("z.object({})", "z.string()"),
  );
  dir.write("a.ts", tool("stable", "changed"));
  await t.waitFor(() => assert.match(mcp.diagnostics, /MCP workflow "other"/));
  assert.deepEqual((await client.listTools()).tools, original);
  assert.deepEqual(await mcp.call("stable"), { result: "original" });
  assert.equal(changes, 0);
  dir.write("b.ts", tool("other", "valid"));
  await t.waitFor(() => assert.equal(changes, 1));
  assert.deepEqual(await mcp.call("stable"), { result: "changed" });
  rmSync(dir.directory, { recursive: true });
  await t.waitFor(() => assert.equal(changes, 2));
  assert.deepEqual((await client.listTools()).tools, []);
  dir.write("new.ts", tool("new", "replacement"));
  await t.waitFor(() => assert.equal(changes, 3));
  assert.deepEqual(await mcp.call("new"), { result: "replacement" });
});

test("title and hint edits refresh the visible override and reject invalid metadata", async (t) => {
  using dir = project();
  using home = project();
  const source = (fields: string) => `export default workflow({
    name: "check", description: "Check changes", input: z.object({}),
    ${fields}, run: () => true,
  });`;
  home.write(
    "user.ts",
    source('title: "User", annotations: { readOnlyHint: true }'),
  );
  const edit = (fields: string) => dir.write("project.ts", source(fields));
  edit('title: "Project", annotations: { openWorldHint: false }');
  await using mcp = await connect(dir.cwd, {
    env: { HOME: home.cwd, USERPROFILE: home.cwd },
  });
  const { client } = mcp;
  const listed = async () => (await client.listTools()).tools[0];
  let changes = 0;
  client.setNotificationHandler("notifications/tools/list_changed", () => {
    changes++;
  });
  assert.equal((await listed()).title, "Project");
  assert.deepEqual((await listed()).annotations, { openWorldHint: false });
  assert.deepEqual(await mcp.call("check"), { result: true });

  edit('title: "Review", annotations: { openWorldHint: false }');
  await t.waitFor(() => assert.equal(changes, 1));
  assert.equal((await listed()).title, "Review");
  edit('title: "Review", annotations: { openWorldHint: true }');
  await t.waitFor(() => assert.equal(changes, 2));
  const valid = await listed();
  assert.deepEqual(valid.annotations, { openWorldHint: true });
  for (const [invalid, message] of [
    ['title: " "', /title/],
    ["annotations: { unknownHint: true }", /unknownHint/],
    ["annotations: { openWorldHint: 1 }", /openWorldHint/],
  ] as const) {
    const offset = mcp.diagnostics.length;
    edit(invalid);
    await t.waitFor(() => assert.match(mcp.diagnostics.slice(offset), message));
    assert.deepEqual(await listed(), valid);
    assert.equal(changes, 2);
  }
  rmSync(join(dir.directory, "project.ts"));
  await t.waitFor(() => assert.equal(changes, 3));
  assert.equal((await listed()).title, "User");
  assert.deepEqual((await listed()).annotations, { readOnlyHint: true });
});

test("pending calls keep their original helper and output validator through reload and removal", async (t) => {
  using dir = project();
  mkdirSync(join(dir.directory, "helpers"), { recursive: true });
  const helper = join(dir.directory, "helpers", "value.ts");
  writeFileSync(helper, 'export const value: string = "original";');
  const publish = (output: string) =>
    dir.write(
      "run.ts",
      `
    import { elicit } from "maniple";
    import { value } from "./helpers/value.ts";
    export default workflow({
      name: "run", description: "Test a helper",
      input: z.object({ ask: z.boolean() }),
      output: ${output},
      async run({ ask }) {
        if (ask) await elicit({ message: "Proceed?", requestedSchema: z.object({}) });
        return value;
      },
    });
  `,
    );
  publish("z.string()");
  await using mcp = await connect(dir.cwd, {
    client: { ...modern, capabilities: { elicitation: { form: {} } } },
  });
  const { client } = mcp;
  let changes = 0;
  client.setNotificationHandler("notifications/tools/list_changed", () => {
    changes++;
  });
  const subscription = await client.listen({ toolsListChanged: true });
  const listed = async () => (await client.listTools()).tools[0].outputSchema;
  assert.deepEqual((await listed())?.properties, {
    result: { type: "string" },
  });
  const response = Promise.withResolvers<void>();
  let asked = false;
  client.setRequestHandler("elicitation/create", async () => {
    asked = true;
    await response.promise;
    return { action: "accept", content: {} };
  });
  const original = mcp.call("run", { ask: true });
  await t.waitFor(() => assert.ok(asked));
  writeFileSync(helper, 'export const value: string = "new";');
  await t.waitFor(async () =>
    assert.deepEqual(await mcp.call("run", { ask: false }), { result: "new" }),
  );
  assert.equal(changes, 0);
  publish("z.string().transform(value => value.length).pipe(z.number())");
  await t.waitFor(() => assert.equal(changes, 1));
  assert.deepEqual((await listed())?.properties, {
    result: { type: "number" },
  });
  assert.deepEqual(await mcp.call("run", { ask: false }), { result: 3 });
  publish("z.date()");
  await t.waitFor(() =>
    assert.match(mcp.diagnostics, /MCP workflow "run".*output/),
  );
  assert.equal(changes, 1);
  assert.deepEqual((await listed())?.properties, {
    result: { type: "number" },
  });
  assert.deepEqual(await mcp.call("run", { ask: false }), { result: 3 });
  rmSync(join(dir.directory, "run.ts"));
  await t.waitFor(() => assert.equal(changes, 2));
  await assert.rejects(
    client.callTool({ name: "run", arguments: { ask: false } }),
    { code: ProtocolErrorCode.InvalidParams },
  );
  response.resolve();
  assert.deepEqual(await original, { result: "original" });
  await subscription.close();
});

test("watching recovers when the parent temporarily becomes a file", async (t) => {
  using dir = project();
  const parent = join(dir.cwd, ".agents");
  dir.write("one.ts", tool("one", "original"));
  await using mcp = await connect(dir.cwd);
  rmSync(parent, { recursive: true });
  writeFileSync(parent, "temporarily unavailable");
  await t.waitFor(() => assert.match(mcp.diagnostics, /ENOTDIR/));
  assert.deepEqual(await mcp.call("one"), { result: "original" });
  rmSync(parent);
  dir.write("two.ts", tool("two", "replacement"));
  await t.waitFor(async () =>
    assert.deepEqual(await mcp.call("two"), { result: "replacement" }),
  );
  rmSync(parent, { recursive: true });
  await t.waitFor(async () =>
    assert.deepEqual((await mcp.client.listTools()).tools, []),
  );
});
