import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import manifest from "#plugin" with { type: "json" };
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = resolve(import.meta.dirname, "..");

test(
  "the built MCP server runs extract_issues with local Codex",
  { timeout: 180_000 },
  async (t) => {
    using home = mkdtempDisposableSync(resolve(tmpdir(), "maniple mcp "));
    const client = new Client({
      name: "maniple-integration",
      version: manifest.version,
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(root, "dist/mcp/stdio.js")],
      cwd: resolve(root, "examples"),
      env: {
        HOME: home.path,
        USERPROFILE: home.path,
        CODEX_HOME: process.env.CODEX_HOME || resolve(homedir(), ".codex"),
      },
    });
    const options = { signal: t.signal, timeout: 10_000 };

    try {
      await client.connect(transport, options);
      const { tools } = await client.listTools({}, options);
      assert.deepEqual(
        tools.map(({ name }) => name),
        ["extract_issues"],
      );
      const response = await client.callTool(
        {
          name: "extract_issues",
          arguments: {
            text: "Fix bug-42 after API-7. See BUG-42 for details.",
          },
        },
        { signal: t.signal, timeout: 170_000 },
      );
      assert.ok(!response.isError, JSON.stringify(response.content));
      assert.deepEqual(response.structuredContent, {
        keys: ["BUG-42", "API-7"],
      });
      t.diagnostic(JSON.stringify(response.structuredContent));
    } finally {
      await client.close();
    }
  },
);
