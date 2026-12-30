import { registerHooks } from "node:module";
import { sep } from "node:path";
import { pathToFileURL } from "node:url";
import { isTrustedProject } from "../harnesses/codex/codex.ts";
import {
  discoverWorkflows,
  workflowDirectory,
  type WorkflowRegistry,
} from "../mcp/discovery.ts";

export async function discoverPluginWorkflows(
  cwd: string,
): Promise<WorkflowRegistry> {
  const trusted = await isTrustedProject(cwd).catch(() => false);
  if (!trusted) {
    console.error(
      `Maniple skipped discovery. Codex did not confirm trust for ${cwd}.`,
    );
    return new Map();
  }

  // Resolve the package self-reference here, before any project imports.
  const sdk = import.meta.resolve("maniple");
  const directory = pathToFileURL(workflowDirectory(cwd) + sep).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "maniple") return { url: sdk, shortCircuit: true };
      const result = nextResolve(specifier, context);
      if (result.url.startsWith(directory) && result.url.endsWith(".ts")) {
        return { ...result, format: "module-typescript" };
      }
      return result;
    },
  });
  return discoverWorkflows(cwd);
}
