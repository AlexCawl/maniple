import { Console } from "node:console";
import { finished } from "node:stream/promises";
import { parseArgs } from "node:util";
import {
  serveStdio,
  StdioServerTransport,
} from "@modelcontextprotocol/server/stdio";
import { createCodexHarness } from "../harnesses/codex/codex.ts";
import { discoverPluginWorkflows } from "../plugin/discovery.ts";
import { createRunRegistry } from "../runtime/runs.ts";
import { createRuntime } from "../runtime/runtime.ts";
import { discoverWorkflows } from "./discovery.ts";
import { createServerFactory } from "./server.ts";

// Keep stdout reserved for MCP, including during workflow module evaluation.
globalThis.console = new Console(process.stderr);

const { values } = parseArgs({
  options: {
    "codex-read-only": { type: "boolean" },
    "codex-plugin": { type: "boolean" },
  },
});
const cwd = process.cwd();
const plugin = values["codex-plugin"];
const workflows = plugin
  ? await discoverPluginWorkflows(cwd)
  : await discoverWorkflows(cwd);
await using harness = createCodexHarness(
  plugin || values["codex-read-only"]
    ? { sandbox: "read-only", approvalPolicy: "never" }
    : {},
);
const runs = createRunRegistry(createRuntime({ cwd, harness }));
const createServer = createServerFactory(workflows, runs);
if (plugin) {
  // Codex pools stateless servers across threads. Use a session per catalog.
  const server = createServer();
  server.onerror = console.error;
  await server.connect(new StdioServerTransport());
} else {
  serveStdio(createServer, { onerror: console.error });
}
await finished(process.stdin, { writable: false });
