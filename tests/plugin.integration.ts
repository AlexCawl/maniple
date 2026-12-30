import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const plugin = "maniple@maniple-local";

test(
  "Codex loads the skill and runs its starter in the opted-in project",
  {
    timeout: 30_000,
  },
  async (t) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple plugin "));
    const base = realpathSync(temp.path);
    const home = join(base, "profile");
    const project = join(base, "project");
    const workflows = join(project, ".agents", "workflows");
    const env = {
      PATH: process.env.PATH,
      HOME: base,
      CODEX_HOME: home,
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: base,
    };
    mkdirSync(home);
    mkdirSync(workflows, { recursive: true });
    mkdirSync(join(project, ".codex"));
    mkdirSync(join(project, "node_modules"));
    symlinkSync(root, join(project, "node_modules", "maniple"), "junction");
    writeFileSync(join(project, "package.json"), '{"type":"module"}');

    function codex(cwd: string, ...args: string[]) {
      return JSON.parse(
        execFileSync("codex", [...args, "--json"], {
          cwd,
          env,
          encoding: "utf8",
          timeout: 10_000,
        }),
      );
    }

    codex(base, "plugin", "marketplace", "add", root);
    const installed = codex(base, "plugin", "add", plugin);
    assert.equal(installed.pluginId, plugin);
    assert.equal(codex(project, "mcp", "get", "maniple").enabled, false);

    writeFileSync(
      join(project, ".codex", "config.toml"),
      `[plugins."${plugin}".mcp_servers.maniple]\nenabled = true\n`,
    );
    assert.equal(codex(project, "mcp", "get", "maniple").enabled, false);

    appendFileSync(
      join(home, "config.toml"),
      `\n[projects.${JSON.stringify(project)}]\ntrust_level = "trusted"\n`,
    );
    assert.equal(codex(base, "mcp", "get", "maniple").enabled, false);
    assert.partialDeepStrictEqual(codex(project, "mcp", "get", "maniple"), {
      enabled: true,
      transport: {
        args: ["node_modules/maniple/dist/mcp/stdio.js", "--codex-read-only"],
        env_vars: ["CODEX_HOME"],
      },
    });

    // Start outside the project to distinguish the server's cwd from the thread's.
    const child = spawn("codex", ["app-server", "--stdio"], {
      cwd: base,
      env,
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 20_000,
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
        assert.ok(!line.done, `Codex closed during ${method}`);
        const message = JSON.parse(line.value);
        if (message.method || message.id !== id) continue;
        assert.ifError(message.error);
        return message.result;
      }
    }

    try {
      await request("initialize", {
        clientInfo: { name: "maniple_plugin_test", version: "0.1.0" },
        capabilities: null,
      });
      send({ method: "initialized" });
      const { data } = await request("skills/list", { cwds: [project] });
      const skill = data[0].skills.find(
        (s: { pluginId: string }) => s.pluginId === plugin,
      );
      assert.ok(skill?.enabled);
      assert.equal(skill.name, "maniple:workflow-authoring");
      copyFileSync(
        join(dirname(skill.path), "assets", "issue-key.ts"),
        join(workflows, "issue-key.ts"),
      );

      const { thread } = await request("thread/start", {
        cwd: project,
        ephemeral: true,
        sandbox: "read-only",
        approvalPolicy: "never",
      });
      const threadId = thread.id;
      const servers = await request("mcpServerStatus/list", {
        threadId,
        serverName: "maniple",
      });
      const [server] = servers.data;
      assert.equal(server.pluginId, plugin);
      assert.deepEqual(Object.keys(server.tools).sort(), [
        "issue_key",
        "maniple_cancel_run",
        "maniple_get_run",
      ]);
      assert.partialDeepStrictEqual(server.tools.issue_key.inputSchema, {
        required: ["number"],
        properties: {
          number: { type: "integer" },
          project: { default: "BUG" },
        },
      });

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
      const { runId } = await call("issue_key", { number: 42 });
      assert.ok(runId);
      await t.waitFor(
        async () => {
          const state = await call("maniple_get_run", { runId });
          assert.deepEqual(state, {
            status: "completed",
            result: { key: "BUG-42" },
          });
          return true;
        },
        { interval: 20, timeout: 3000 },
      );
      await request("thread/unsubscribe", { threadId });
    } finally {
      child.stdin.end();
      await closed;
    }
  },
);
