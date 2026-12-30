import { readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { Workflow } from "../sdk/workflow.ts";

type DiscoveredWorkflow = Workflow<z.ZodType, unknown>;
export type WorkflowRegistry = ReadonlyMap<string, DiscoveredWorkflow>;

const metadata = z.object({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  description: z.string().trim().min(1),
  input: z.instanceof(z.ZodType),
});

export function workflowDirectory(cwd: string): string {
  return join(cwd, ".agents", "workflows");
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

async function workflowFiles(cwd: string) {
  let directory;
  try {
    directory = await realpath(workflowDirectory(cwd));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const path = relative(await realpath(cwd), directory);
  if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) {
    throw new Error(`Workflow directory is outside the project: ${directory}`);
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

export async function discoverWorkflows(
  cwd: string,
): Promise<WorkflowRegistry> {
  const workflows = new Map<string, DiscoveredWorkflow>();
  const sources = new Map<string, string>();
  for (const path of await workflowFiles(cwd)) {
    const { default: workflow } = await import(pathToFileURL(path).href);
    assertWorkflow(workflow, path);
    const { name } = workflow.meta;
    const previous = sources.get(name);
    if (previous) {
      throw new Error(
        `Duplicate workflow "${name}" in ${previous} and ${path}`,
      );
    }
    sources.set(name, path);
    workflows.set(name, workflow);
  }
  return workflows;
}
