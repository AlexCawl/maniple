import { readdir, realpath } from "node:fs/promises";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Workflow, WorkflowMetadata } from "../sdk/workflow.ts";

type DiscoveredWorkflow = Workflow<z.ZodType, unknown>;
export interface WorkflowList {
  workflows: ReadonlyMap<string, DiscoveredWorkflow>;
  tools: Tool[];
}

const metadata = z.object({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  description: z.string().trim().min(1),
  input: z.instanceof(z.ZodType),
});
const objectSchema = z.looseObject({ type: z.literal("object") });

export function workflowDirectory(root: string) {
  return join(root, ".agents", "maniple");
}

export function workflowImports() {
  const sdk = import.meta.resolve(`../index${extname(import.meta.filename)}`);
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "maniple") return { url: sdk, shortCircuit: true };
      const result = nextResolve(specifier, context);
      if (
        !result.url.startsWith("file:") ||
        result.url === sdk ||
        result.url.includes("/node_modules/")
      )
        return result;

      // Carry the importing workflow's revision into its local helpers.
      const url = new URL(result.url);
      const revision =
        url.searchParams.get("maniple") ??
        (context.parentURL &&
          new URL(context.parentURL).searchParams.get("maniple"));
      if (!revision) return result;
      url.searchParams.set("maniple", revision);
      return {
        ...result,
        url: url.href,
        ...(url.pathname.endsWith(".ts") && { format: "module-typescript" }),
      };
    },
  });
}

function assertWorkflow(
  value: unknown,
  file: string,
): asserts value is DiscoveredWorkflow {
  if (typeof value !== "function" || !("meta" in value)) {
    throw new Error(`Expected a default workflow export in ${file}`);
  }
  const parsed = metadata.safeParse(value.meta);
  if (!parsed.success) {
    throw new Error(`Invalid workflow metadata in ${file}`, {
      cause: parsed.error,
    });
  }
}

function toTool({ name, description, input }: WorkflowMetadata): Tool {
  try {
    const schema = z.toJSONSchema(input, { io: "input" });
    return { name, description, inputSchema: objectSchema.parse(schema) };
  } catch (cause) {
    throw new Error(
      `MCP workflow "${name}" needs an object input representable in JSON Schema`,
      { cause },
    );
  }
}

export function inRoot(root: string, directory: string) {
  const path = relative(root, directory);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

async function workflowFiles(root: string, source: string) {
  let directory;
  try {
    directory = await realpath(workflowDirectory(root));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  if (!inRoot(await realpath(root), directory)) {
    throw new Error(
      `Workflow directory is outside the ${source}: ${directory}`,
    );
  }

  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".d.ts"),
    )
    .map((entry) => join(directory, entry.name))
    .sort();
}

let revision = 0;

export async function discoverWorkflows(
  cwd: string,
  home = homedir(),
): Promise<WorkflowList> {
  const workflows = new Map<string, DiscoveredWorkflow>();
  const tools: Tool[] = [];
  const version = String(++revision);
  for (const root of new Set([cwd, home])) {
    const sources = new Map<string, string>();
    const files = await workflowFiles(
      root,
      root === cwd ? "project" : "user home",
    );
    for (const path of files) {
      const url = pathToFileURL(path);
      url.searchParams.set("maniple", version);
      const { default: workflow } = await import(url.href);
      assertWorkflow(workflow, path);
      const { name } = workflow.meta;
      const previous = sources.get(name);
      if (previous) {
        throw new Error(
          `Duplicate workflow "${name}" in ${previous} and ${path}`,
        );
      }
      sources.set(name, path);
      const tool = toTool(workflow.meta);
      if (workflows.has(name)) continue;
      tools.push(tool);
      workflows.set(name, workflow);
    }
  }
  return { workflows, tools };
}
