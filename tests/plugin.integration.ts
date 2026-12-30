import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";

const root = resolve(import.meta.dirname, "..");
const releaseProfile = process.env.MANIPLE_TEST_RELEASE_PROFILE;
const plugin = releaseProfile ? "maniple@maniple" : "maniple@maniple-local";
const { version } = JSON.parse(
  readFileSync(join(root, "plugins/maniple/.codex-plugin/plugin.json"), "utf8"),
);
const release = `maniple-${version}`;
const controls = ["maniple_cancel_run", "maniple_get_run"];

function write(file: string, content: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function snapshot(cwd: string) {
  return readdirSync(cwd, { recursive: true, encoding: "utf8" })
    .sort()
    .map((file) => {
      const path = join(cwd, file);
      return [
        file,
        statSync(path).isFile() ? readFileSync(path, "utf8") : null,
      ];
    });
}

function install(base: string) {
  const home = join(base, "profile");
  const env = {
    PATH: process.env.PATH,
    HOME: base,
    CODEX_HOME: home,
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: base,
  };
  function codex(cwd: string, ...args: string[]) {
    return JSON.parse(
      execFileSync("codex", [...args, "--json"], {
        cwd,
        env,
        encoding: "utf8",
        timeout: 15_000,
      }),
    );
  }
  let path: string;
  if (releaseProfile) {
    // Give each offline test a fresh copy of the same installed release.
    cpSync(releaseProfile, home, { recursive: true });
    path = join(home, "plugins/cache/maniple/maniple", version);
  } else {
    mkdirSync(home);
    execFileSync("tar", [
      "-xzf",
      join(root, "dist", release + ".tar.gz"),
      "-C",
      base,
    ]);
    codex(base, "plugin", "marketplace", "add", join(base, release));
    const installed = codex(base, "plugin", "add", plugin);
    assert.equal(installed.pluginId, plugin);
    assert.equal(installed.version, version);
    path = installed.installedPath;
  }
  assert.ok(realpathSync(path).startsWith(home));
  function project(
    name: string,
    trust: "trusted" | "untrusted" | "unknown" = "trusted",
  ) {
    const cwd = join(base, name);
    mkdirSync(cwd);
    if (trust !== "unknown")
      appendFileSync(
        join(home, "config.toml"),
        `\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "${trust}"\n`,
      );
    return {
      cwd,
      workflows: join(cwd, ".agents", "workflows"),
      config: join(cwd, ".codex", "config.toml"),
    };
  }
  return { base, home, env, codex, path, project };
}

function app({ base, env }: ReturnType<typeof install>) {
  // Start outside the project to distinguish the server's cwd from the thread's.
  const child = spawn("codex", ["app-server", "--stdio"], {
    cwd: base,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 45_000,
  });
  let diagnostics = "";
  child.stderr.on("data", (chunk) => {
    diagnostics += chunk;
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const send = (message: object) =>
    child.stdin.write(JSON.stringify(message) + "\n");
  let nextId = 0;
  async function request(method: string, params: object) {
    const id = ++nextId;
    send({ id, method, params });
    while (true) {
      const line = await lines.next();
      assert.ok(!line.done, `Codex closed during ${method}: ${diagnostics}`);
      const message = JSON.parse(line.value);
      if (message.method || message.id !== id) continue;
      assert.ifError(message.error);
      return message.result;
    }
  }

  return {
    request,
    async initialize() {
      await request("initialize", {
        clientInfo: { name: "maniple_plugin_test", version },
        capabilities: null,
      });
      send({ method: "initialized" });
    },
    async open(cwd: string) {
      const { thread } = await request("thread/start", {
        cwd,
        ephemeral: true,
        sandbox: "read-only",
        approvalPolicy: "never",
      });
      const threadId = thread.id;
      async function status() {
        const { data } = await request("mcpServerStatus/list", {
          threadId,
          serverName: "maniple",
        });
        assert.equal(data.length, 1, diagnostics);
        return data[0];
      }
      const server = await status();
      assert.ok(!server.toolsError, server.toolsError + "\n" + diagnostics);
      async function invoke(tool: string, args: object) {
        return request("mcpServer/tool/call", {
          threadId,
          server: "maniple",
          tool,
          arguments: args,
        });
      }
      async function call(tool: string, args: object) {
        const result = await invoke(tool, args);
        assert.ok(!result.isError, JSON.stringify(result.content));
        return result.structuredContent;
      }
      return {
        server,
        status,
        call,
        invoke,
        async result(t: TestContext, runId: string) {
          return t.waitFor(
            async () => {
              const state = await call("maniple_get_run", { runId });
              assert.notEqual(state.status, "running");
              assert.notEqual(state.status, "cancelling");
              return state;
            },
            { interval: 40, timeout: 15_000 },
          );
        },
        async [Symbol.asyncDispose]() {
          await request("thread/unsubscribe", { threadId });
        },
      };
    },
    async [Symbol.asyncDispose]() {
      child.stdin.end();
      await closed;
    },
  };
}

test(
  "only explicit profile trust enables imports and manual registration wins",
  { timeout: 60_000 },
  async () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const untrusted = installed.project("rejected", "untrusted");
    const unknown = installed.project("unknown", "unknown");
    const disabled = installed.project("disabled");
    const manual = installed.project("manual");
    const empty = installed.project("empty");
    write(
      unknown.config,
      `[projects.${JSON.stringify(unknown.cwd)}]\ntrust_level = "trusted"\n`,
    );
    write(
      disabled.config,
      `[plugins."${plugin}".mcp_servers.maniple]\nenabled = false\n`,
    );
    write(
      manual.config,
      `[mcp_servers.maniple]
command = "node"
args = [${JSON.stringify(join(installed.path, "dist/mcp/stdio.js"))}, "--codex-read-only"]
cwd = ${JSON.stringify(empty.cwd)}
`,
    );
    const projects = [untrusted, unknown, disabled, manual];
    for (const project of projects) {
      write(
        join(project.workflows, "sentinel.ts"),
        `
      import { writeFileSync } from "node:fs";
      writeFileSync("imported", "yes");
      throw new Error("Unexpected import");
    `,
      );
    }
    const { transport } = installed.codex(empty.cwd, "mcp", "get", "maniple");
    assert.deepEqual(transport.env_vars, ["CODEX_HOME"]);
    assert.deepEqual(transport.args.slice(-2), [
      "--codex-plugin",
      "--codex-read-only",
    ]);
    await using client = app(installed);
    await client.initialize();
    for (const project of projects) {
      await using connection = await client.open(project.cwd);
      const { server } = connection;
      assert.equal(server.pluginId, project === manual ? null : plugin);
      assert.equal(
        server.runtimeStatus,
        project === disabled ? "disabled" : "connected",
      );
      assert.deepEqual(
        Object.keys(server.tools).sort(),
        project === disabled ? [] : controls,
      );
      assert.equal(existsSync(join(project.cwd, "imported")), false);
    }
  },
);

test(
  "the workflow and helper share the installed SDK and Codex profile",
  { timeout: 60_000 },
  async (t) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const project = installed.project("project #1");
    const modules = join(project.cwd, "node_modules");
    write(
      join(modules, "maniple/index.js"),
      'throw new Error("Local SDK loaded")',
    );
    write(join(modules, "local-value/index.js"), 'module.exports = "local"');
    write(
      join(project.workflows, "helpers/details.ts"),
      `
    import { session } from "maniple";
    import value from "local-value";
    export async function details(tag: string) {
      await using worker = await session({ timeoutMs: 10000 });
      return { tag, value, home: process.env.CODEX_HOME, cwd: process.cwd() };
    }
  `,
    );
    write(
      join(project.workflows, "details.ts"),
      `
    import { workflow, z } from "maniple";
    import { details } from "./helpers/details.ts";
    export default workflow({
      name: "details", description: "Check SDK and profile",
      input: z.object({ tag: z.string() }),
      run: ({ tag }) => details(tag),
    });
  `,
    );
    await using client = app(installed);
    await client.initialize();
    await using connection = await client.open(project.cwd);
    const { runId } = await connection.call("details", { tag: "run" });
    const result = await connection.result(t, runId);
    assert.deepEqual(result, {
      status: "completed",
      result: {
        tag: "run",
        value: "local",
        home: installed.home,
        cwd: project.cwd,
      },
    });
  },
);

test(
  "the bundled checker validates the starter without running imports or changing files",
  { timeout: 60_000 },
  () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const { cwd, workflows } = installed.project("author");
    const file = join(workflows, "issue-key.ts");
    const starter = readFileSync(
      join(installed.path, "skills/workflow-authoring/assets/issue-key.ts"),
      "utf8",
    );
    function check(source: string) {
      write(file, source);
      const before = snapshot(cwd);
      const result = spawnSync(
        process.execPath,
        [join(installed.path, "dist/plugin/check.js"), file],
        { cwd, env: installed.env, encoding: "utf8", timeout: 15_000 },
      );
      assert.ifError(result.error);
      assert.deepEqual(snapshot(cwd), before);
      return result;
    }
    const valid = check(starter);
    assert.equal(valid.status, 0, valid.stderr);
    const marker =
      'import { writeFileSync } from "node:fs"; writeFileSync("imported","yes");\n';
    const invalid = check(
      marker +
        starter.replace("return { key:", "number.toUpperCase(); return { key:"),
    );
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /issue-key.ts.*TS2339.*toUpperCase.*number/);
    assert.doesNotMatch(invalid.stderr, /TS2307/);
  },
);

test(
  "a new Codex thread refreshes schema and handler together while the original run stays reachable",
  { timeout: 60_000 },
  async (t) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const { cwd, workflows } = installed.project("editing");
    await using client = app(installed);
    await client.initialize();
    await using empty = await client.open(cwd);
    assert.deepEqual(Object.keys(empty.server.tools).sort(), controls);

    const file = join(workflows, "revision.ts");
    write(
      file,
      `
    import { workflow, z } from "maniple";
    export default workflow({
      name: "revision", description: "First version",
      input: z.strictObject({ hold: z.boolean() }),
      run: ({ hold }) => {
        if (hold) return gate.promise;
        gate.resolve("released");
        return "original";
      },
    });
    const gate = Promise.withResolvers<string>();
  `,
    );
    assert.deepEqual(
      Object.keys((await empty.status()).tools).sort(),
      controls,
    );
    await using first = await client.open(cwd);
    assert.deepEqual(first.server.tools.revision.inputSchema.required, [
      "hold",
    ]);
    const pending = await first.call("revision", { hold: true });
    assert.equal(
      (await first.call("maniple_get_run", pending)).status,
      "running",
    );
    write(
      file,
      `
    import { workflow, z } from "maniple";
    export default workflow({
      name: "revision", description: "Second version",
      input: z.strictObject({ value: z.string() }),
      run: ({ value }) => value.toUpperCase(),
    });
  `,
    );
    await using second = await client.open(cwd);
    assert.deepEqual(second.server.tools.revision.inputSchema.required, [
      "value",
    ]);
    const updated = await second.call("revision", { value: "updated" });
    assert.deepEqual(await second.result(t, updated.runId), {
      status: "completed",
      result: "UPDATED",
    });
    assert.equal(
      (await second.invoke("maniple_get_run", pending)).isError,
      true,
    );
    assert.deepEqual(
      (await first.status()).tools.revision.inputSchema.required,
      ["hold"],
    );
    const original = await first.call("revision", { hold: false });
    assert.deepEqual(await first.result(t, original.runId), {
      status: "completed",
      result: "original",
    });
    assert.deepEqual(await first.result(t, pending.runId), {
      status: "completed",
      result: "released",
    });
  },
);

test(
  "one installation runs the installed starter in two clean trusted projects",
  { timeout: 60_000 },
  async (t) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const first = installed.project("first");
    const second = installed.project("second");
    await using client = app(installed);
    await client.initialize();
    for (const { cwd, workflows } of [first, second]) {
      assert.deepEqual(snapshot(cwd), []);
      const { data } = await client.request("skills/list", { cwds: [cwd] });
      const skill = data[0].skills.find(
        (s: { pluginId: string }) => s.pluginId === plugin,
      );
      assert.ok(skill?.enabled);
      assert.equal(skill.name, "maniple:workflow-authoring");
      const directory = dirname(skill.path);
      assert.equal(resolve(directory, "../.."), installed.path);
      const starter = readFileSync(
        join(directory, "assets", "issue-key.ts"),
        "utf8",
      );
      write(join(workflows, "issue-key.ts"), starter);
    }
    write(
      join(second.workflows, "extra.ts"),
      `
    import { workflow, z } from "maniple";
    export default workflow({
      name: "extra", description: "Only available here",
      input: z.object({}), run: () => true,
    });
  `,
    );
    const before = [snapshot(first.cwd), snapshot(second.cwd)];
    {
      await using a = await client.open(first.cwd);
      await using b = await client.open(second.cwd);
      assert.deepEqual(Object.keys(a.server.tools).sort(), [
        "issue_key",
        ...controls,
      ]);
      assert.deepEqual(Object.keys(b.server.tools).sort(), [
        "extra",
        "issue_key",
        ...controls,
      ]);
      for (const { server } of [a, b]) {
        assert.equal(server.pluginId, plugin);
        assert.equal(server.serverInfo.version, version);
        assert.partialDeepStrictEqual(server.tools.issue_key.inputSchema, {
          required: ["number"],
          properties: {
            number: { type: "integer" },
            project: { default: "BUG" },
          },
        });
      }
      const runA = await a.call("issue_key", { number: 42 });
      const runB = await b.call("issue_key", { project: "API", number: 7 });
      assert.ok(runA.runId && runB.runId);
      assert.deepEqual(await a.result(t, runA.runId), {
        status: "completed",
        result: { key: "BUG-42" },
      });
      assert.deepEqual(await b.result(t, runB.runId), {
        status: "completed",
        result: { key: "API-7" },
      });
      assert.equal((await a.invoke("maniple_get_run", runB)).isError, true);
      assert.equal((await b.invoke("maniple_get_run", runA)).isError, true);
    }
    assert.deepEqual([snapshot(first.cwd), snapshot(second.cwd)], before);
  },
);
