import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import manifest from "#plugin" with { type: "json" };
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";

const root = resolve(import.meta.dirname, "..");
const runState = z.looseObject({ status: z.string() });

test(
  "the built MCP server runs extract_issues with local Codex",
  { timeout: 180_000 },
  async (t) => {
    const client = new Client({
      name: "maniple-integration",
      version: manifest.version,
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(root, "dist/mcp/stdio.js")],
      cwd: resolve(root, "examples"),
      env: process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {},
    });
    const options = { signal: t.signal, timeout: 10_000 };

    async function call(name: string, args: Record<string, unknown>) {
      const response = await client.callTool(
        { name, arguments: args },
        options,
      );
      assert.ok(!response.isError, JSON.stringify(response.content));
      return response.structuredContent;
    }

    try {
      await client.connect(transport, options);
      const { tools } = await client.listTools({}, options);
      const names = tools.map(({ name }) => name);
      assert.ok(names.includes("extract_issues"));
      assert.ok(names.includes("maniple_get_run"));

      const ack = await call("extract_issues", {
        text: "Fix bug-42 after API-7. See BUG-42 for details.",
      });
      const { runId } = z.strictObject({ runId: z.uuidv4() }).parse(ack);
      const get = async () =>
        runState.parse(await call("maniple_get_run", { runId }));
      let state = await get();
      while (state.status === "running") {
        await delay(500, undefined, { signal: t.signal });
        state = await get();
      }
      assert.deepEqual(state, {
        status: "completed",
        result: { keys: ["BUG-42", "API-7"] },
      });
      assert.deepEqual(await get(), state);
      t.diagnostic(JSON.stringify(state));
    } finally {
      await client.close();
    }
  },
);
