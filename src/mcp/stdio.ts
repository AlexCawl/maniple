import { Console } from "node:console";
import { finished } from "node:stream/promises";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  createCodexHarness,
  isTrustedProject,
} from "../harnesses/codex/codex.ts";
import { createRuntime } from "../runtime/runtime.ts";
import { watchWorkflows } from "./catalog.ts";
import { createServerFactory } from "./server.ts";

// Keep stdout reserved for MCP, including during workflow module evaluation.
globalThis.console = new Console(process.stderr);

const { values } = parseArgs({
  options: { "codex-plugin": { type: "boolean" } },
});
const cwd = process.cwd();
await using catalog = await watchWorkflows(
  cwd,
  values["codex-plugin"] ? isTrustedProject : undefined,
);
await using harness = createCodexHarness();
const runtime = createRuntime({ cwd, harness });
serveStdio(createServerFactory(catalog, runtime), { onerror: console.error });
await finished(process.stdin, { writable: false });
