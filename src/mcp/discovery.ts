import { constants, lstatSync } from "node:fs";
import { readdir, readFile, realpath } from "node:fs/promises";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  Resource,
  TextResourceContents,
  Tool,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { toolDetails, type Workflow } from "../sdk/workflow.ts";

type DiscoveredWorkflow = Workflow<z.ZodType, unknown>;
export interface WorkflowList {
  workflows: ReadonlyMap<string, DiscoveredWorkflow>;
  tools: Tool[];
  resources: Resource[];
  contents: ReadonlyMap<string, TextResourceContents>;
}

const metadata = toolDetails.extend({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  description: z.string().trim().min(1),
  input: z.instanceof(z.ZodType),
  output: z.instanceof(z.ZodType).optional(),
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
    throw new Error(
      `Invalid workflow metadata in ${file}: ${parsed.error.message}`,
      {
        cause: parsed.error,
      },
    );
  }
}

function resultSchema(output: z.ZodType) {
  const wrapped = z.toJSONSchema(z.object({ result: output }), {
    io: "output",
  });
  const shapes = new Set<"object" | "result">();
  function inspect(schema?: z.core.JSONSchema.JSONSchema | boolean) {
    if (schema && typeof schema === "object") {
      if (schema.type) {
        for (const type of [schema.type].flat()) {
          shapes.add(type === "object" ? "object" : "result");
        }
        return;
      }
      if (schema.enum || "const" in schema) {
        shapes.add("result");
        return;
      }
      if (schema.$ref?.startsWith("#/$defs/")) {
        return inspect(wrapped.$defs?.[schema.$ref.slice("#/$defs/".length)]);
      }
      const variants = schema.anyOf ?? schema.oneOf ?? schema.allOf;
      if (variants) return variants.forEach(inspect);
    }
    throw new Error("Cannot determine the output shape");
  }
  inspect(wrapped.properties?.result);
  // An absent return becomes { result: null } on the wire.
  if (!wrapped.required) shapes.add("result");
  if (shapes.size !== 1) throw new Error("Mixed object and non-object output");
  if (shapes.has("object")) {
    return objectSchema.parse({
      ...z.toJSONSchema(output, { io: "output" }),
      type: "object",
    });
  }
  if (!wrapped.required) {
    return objectSchema.parse(
      z.toJSONSchema(z.object({ result: output.nullable() }).required()),
    );
  }
  return objectSchema.parse(wrapped);
}

function toTool({
  name,
  description,
  input,
  output,
  title,
  annotations,
}: DiscoveredWorkflow["meta"]): Tool {
  let inputSchema;
  try {
    const schema = z.toJSONSchema(input, { io: "input" });
    inputSchema = objectSchema.parse(schema);
  } catch (cause) {
    throw new Error(
      `MCP workflow "${name}" needs an object input representable in JSON Schema`,
      { cause },
    );
  }
  try {
    return {
      name,
      description,
      inputSchema,
      ...(title !== undefined && { title }),
      ...(annotations !== undefined && { annotations }),
      ...(output !== undefined && { outputSchema: resultSchema(output) }),
    };
  } catch (cause) {
    throw new Error(
      `MCP workflow "${name}" needs an output representable in JSON Schema with a consistent result shape`,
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

function captureSources(version: string) {
  const sources = new Map<string, string>();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  // An entry may already have loaded as another workflow's dependency.
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      const { source } = result;
      if (url.endsWith(`.ts?maniple=${version}`) && source !== undefined) {
        sources.set(
          url,
          typeof source === "string" ? source : decoder.decode(source),
        );
      }
      return result;
    },
  });
  return { sources, [Symbol.dispose]: () => hooks.deregister() };
}

let revision = 0;

export async function discoverWorkflows(
  cwd: string,
  home = homedir(),
): Promise<WorkflowList> {
  const workflows = new Map<string, DiscoveredWorkflow>();
  const tools: Tool[] = [];
  const resources: Resource[] = [];
  const contents = new Map<string, TextResourceContents>();
  function addResource(name: string, kind: "source" | "docs", text: string) {
    const uri = `maniple://workflows/${name}/${kind}`;
    const mimeType = kind === "source" ? "text/typescript" : "text/markdown";
    resources.push({ uri, name: `${name} ${kind}`, mimeType });
    contents.set(uri, { uri, mimeType, text });
  }

  const version = String(++revision);
  using loaded = captureSources(version);
  for (const root of new Set([cwd, home])) {
    const sources = new Map<string, string>();
    const files = await workflowFiles(
      root,
      root === cwd ? "project" : "user home",
    );
    for (const path of files) {
      if ((await realpath(path)) !== path) continue;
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
      const source = loaded.sources.get(url.href);
      if (source === undefined)
        throw new Error(`Missing workflow source for ${path}`);
      addResource(name, "source", source);
      const docs = path.slice(0, -3) + ".md";
      if (
        lstatSync(docs, { throwIfNoEntry: false })?.isFile() &&
        (await realpath(docs)) === docs
      ) {
        const text = await readFile(docs, {
          encoding: "utf8",
          flag: constants.O_RDONLY | constants.O_NOFOLLOW,
        });
        addResource(name, "docs", text);
      }
    }
  }
  return { workflows, tools, resources, contents };
}
