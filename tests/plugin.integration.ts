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
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import manifest from "#plugin" with { type: "json" };

const root = resolve(import.meta.dirname, "..");
const releaseProfile = process.env.MANIPLE_TEST_RELEASE_PROFILE;
const plugin = releaseProfile ? "maniple@maniple" : "maniple@maniple-local";
const { version } = manifest;
const release = `maniple-${version}`;
const guide = "maniple://docs/sdk";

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
      workflows: join(cwd, ".agents", "maniple"),
      config: join(cwd, ".codex", "config.toml"),
    };
  }
  return {
    base,
    home,
    env,
    codex,
    path,
    project,
    userWorkflows: join(base, ".agents", "maniple"),
  };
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
      async function call(tool: string, args: object) {
        const result = await request("mcpServer/tool/call", {
          threadId,
          server: "maniple",
          tool,
          arguments: args,
        });
        assert.ok(!result.isError, JSON.stringify(result.content));
        return result.structuredContent;
      }
      return {
        server,
        status,
        call,
        uris: server.resources.map(({ uri }: { uri: string }) => uri).sort(),
        async read(uri: string) {
          const { contents } = await request("mcpServer/resource/read", {
            threadId,
            server: "maniple",
            uri,
          });
          return contents;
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
args = [${JSON.stringify(join(installed.path, "dist/mcp/stdio.js"))}]
cwd = ${JSON.stringify(empty.cwd)}
`,
    );
    const projects = [untrusted, unknown, disabled, manual];
    for (const workflows of [
      installed.userWorkflows,
      ...projects.map((project) => project.workflows),
    ]) {
      write(
        join(workflows, "sentinel.ts"),
        `
      import { writeFileSync } from "node:fs";
      writeFileSync("imported", "yes");
      throw new Error("Unexpected import");
    `,
      );
    }
    const config = installed.codex(empty.cwd, "mcp", "get", "maniple");
    assert.equal(config.tool_timeout_sec, 3600);
    assert.deepEqual(config.transport.env_vars, ["CODEX_HOME"]);
    assert.equal(config.transport.args.at(-1), "--codex-plugin");
    await using client = app(installed);
    await client.initialize();
    for (const project of projects) {
      if (project === manual)
        rmSync(join(installed.userWorkflows, "sentinel.ts"));
      await using connection = await client.open(project.cwd);
      const { server } = connection;
      assert.equal(server.pluginId, project === manual ? null : plugin);
      assert.equal(
        server.runtimeStatus,
        project === disabled ? "disabled" : "connected",
      );
      assert.deepEqual(Object.keys(server.tools), []);
      assert.deepEqual(connection.uris, project === disabled ? [] : [guide]);
      assert.equal(existsSync(join(project.cwd, "imported")), false);
    }
  },
);

test(
  "project and user helpers share the installed SDK and run in the calling project",
  { timeout: 60_000 },
  async () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const project = installed.project("project #1");
    const other = installed.project("project #2");
    for (const [source, workflows, directory] of [
      ["project", project.workflows, project.cwd],
      ["user", installed.userWorkflows, installed.base],
    ]) {
      const modules = join(directory, "node_modules");
      write(
        join(modules, "maniple/index.js"),
        'throw new Error("Local SDK loaded")',
      );
      write(
        join(modules, "local-value/index.js"),
        `module.exports = "${source}"`,
      );
      write(
        join(workflows, "helpers/details.ts"),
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
        join(workflows, "details.ts"),
        `
    import { workflow, z } from "maniple";
    import { details } from "./helpers/details.ts";
    export default workflow({
      name: "${source}", description: "Check SDK and profile",
      input: z.object({ tag: z.string() }),
      run: ({ tag }) => details(tag),
    });
  `,
      );
    }
    await using client = app(installed);
    await client.initialize();
    for (const { cwd } of [project, other]) {
      await using connection = await client.open(cwd);
      const names = cwd === project.cwd ? ["project", "user"] : ["user"];
      assert.deepEqual(Object.keys(connection.server.tools).sort(), names);
      assert.deepEqual(connection.uris, [
        guide,
        ...names.map((name) => `maniple://workflows/${name}/source`),
      ]);
      for (const value of names) {
        assert.deepEqual(await connection.call(value, { tag: "run" }), {
          tag: "run",
          value,
          home: installed.home,
          cwd,
        });
      }
    }
  },
);

test(
  "the bundled checker validates the starter without running imports or changing files",
  { timeout: 60_000 },
  () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const { cwd, workflows } = installed.project("author");
    const starter = readFileSync(
      join(installed.path, "skills/workflow-authoring/assets/issue-key.ts"),
      "utf8",
    );
    function check(source: string) {
      const files = [workflows, installed.userWorkflows].map((directory) =>
        join(directory, "issue-key.ts"),
      );
      for (const file of files) write(file, source);
      const before = [snapshot(cwd), snapshot(installed.userWorkflows)];
      const result = spawnSync(
        process.execPath,
        [join(installed.path, "dist/plugin/check.js"), ...files],
        { cwd, env: installed.env, encoding: "utf8", timeout: 15_000 },
      );
      assert.ifError(result.error);
      assert.deepEqual(
        [snapshot(cwd), snapshot(installed.userWorkflows)],
        before,
      );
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
    assert.equal(
      invalid.stderr.match(/issue-key\.ts.*TS2339.*toUpperCase.*number/g)
        ?.length,
      2,
      invalid.stderr,
    );
    assert.doesNotMatch(invalid.stderr, /TS2307/);
  },
);

test(
  "new Codex chats list refreshed tools and running servers use edited implementations",
  { timeout: 60_000 },
  async (t) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const installed = install(realpathSync(temp.path));
    const { cwd, workflows } = installed.project("editing");
    await using client = app(installed);
    await client.initialize();
    await using empty = await client.open(cwd);
    assert.deepEqual(Object.keys(empty.server.tools), []);
    assert.deepEqual(empty.uris, [guide]);
    const text = readFileSync(
      join(installed.path, "skills/workflow-authoring/references/sdk.md"),
      "utf8",
    );
    assert.deepEqual(await empty.read(guide), [
      { uri: guide, mimeType: "text/markdown", text },
    ]);

    const file = join(workflows, "revision.ts");
    write(join(workflows, "revision.md"), "# Revision");
    write(
      file,
      `
    import { workflow, z } from "maniple";
    export default workflow({
      name: "revision", description: "First version",
      input: z.strictObject({ original: z.string() }),
      run: ({ original }) => original,
    });
  `,
    );
    const options = { timeout: 10_000, interval: 200 };
    await t.waitFor(
      async () =>
        assert.deepEqual(await empty.call("revision", { original: "one" }), {
          result: "one",
        }),
      options,
    );
    t.diagnostic(
      `Open chat after creation: ${JSON.stringify(Object.keys((await empty.status()).tools))}`,
    );
    await using first = await client.open(cwd);
    const docs = "maniple://workflows/revision/docs";
    const source = "maniple://workflows/revision/source";
    assert.deepEqual(first.uris, [guide, docs, source]);
    assert.deepEqual(await first.read(docs), [
      { uri: docs, mimeType: "text/markdown", text: "# Revision" },
    ]);
    assert.deepEqual(await first.read(source), [
      {
        uri: source,
        mimeType: "text/typescript",
        text: readFileSync(file, "utf8"),
      },
    ]);
    assert.deepEqual(first.server.tools.revision.inputSchema.required, [
      "original",
    ]);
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
    await t.waitFor(
      async () =>
        assert.deepEqual(await first.call("revision", { value: "edited" }), {
          result: "EDITED",
        }),
      options,
    );
    t.diagnostic(
      `Open chat after edit: ${JSON.stringify((await first.status()).tools.revision.inputSchema.required)}`,
    );
    await using second = await client.open(cwd);
    assert.deepEqual(second.server.tools.revision.inputSchema.required, [
      "value",
    ]);
    assert.deepEqual(await second.call("revision", { value: "updated" }), {
      result: "UPDATED",
    });
  },
);

test(
  "one installation runs the installed starter in two clean trusted projects",
  { timeout: 60_000 },
  async () => {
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
      assert.deepEqual(Object.keys(a.server.tools).sort(), ["issue_key"]);
      assert.deepEqual(Object.keys(b.server.tools).sort(), [
        "extra",
        "issue_key",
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
      assert.deepEqual(await a.call("issue_key", { number: 42 }), {
        key: "BUG-42",
      });
      assert.deepEqual(
        await b.call("issue_key", { project: "API", number: 7 }),
        { key: "API-7" },
      );
      assert.deepEqual(await b.call("extra", {}), { result: true });
    }
    assert.deepEqual([snapshot(first.cwd), snapshot(second.cwd)], before);
  },
);
