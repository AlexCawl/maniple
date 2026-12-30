import { Console } from "node:console";
import { finished } from "node:stream/promises";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createCodexHarness } from "../harnesses/codex/codex.ts";
import { createRunRegistry } from "../runtime/runs.ts";
import { createRuntime } from "../runtime/runtime.ts";
import { discoverWorkflows } from "./discovery.ts";
import { createServerFactory } from "./server.ts";

// Keep stdout reserved for MCP, including during workflow module evaluation.
globalThis.console = new Console(process.stderr);

const { values } = parseArgs({
  options: { "codex-read-only": { type: "boolean" } },
});
const cwd = process.cwd();
const workflows = await discoverWorkflows(cwd);
await using harness = createCodexHarness(
  values["codex-read-only"]
    ? { sandbox: "read-only", approvalPolicy: "never" }
    : {},
);
const runs = createRunRegistry(createRuntime({ cwd, harness }));
serveStdio(createServerFactory(workflows, runs), { onerror: console.error });
await finished(process.stdin, { writable: false });
