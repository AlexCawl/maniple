import { addAbortListener } from "node:events";
import { readFileSync } from "node:fs";
import {
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  type CallToolResult,
  type McpRequestContext,
} from "@modelcontextprotocol/server";
import {
  declaresTasksExtension,
  InMemoryTaskStore,
  TasksExtension,
} from "@modelcontextprotocol/server/ext/tasks";
import { z } from "zod";
import plugin from "#plugin" with { type: "json" };
import type { createRuntime } from "../runtime/runtime.ts";
import type { Interactions } from "../runtime/scope.ts";
import type { WorkflowCatalog } from "./catalog.ts";
import { createInteractions, taskInteractions } from "./interactions.ts";

const json = z.json();
const instructions =
  "Before each task, check for a matching Maniple workflow even if not requested. Run it only if all actions are in scope. To create, edit, or debug workflows, use the workflow-authoring skill. If unavailable, read the MCP resource maniple://docs/sdk";
const guide = {
  uri: "maniple://docs/sdk",
  name: "Maniple SDK guide",
  mimeType: "text/markdown",
};
const guideText = readFileSync(
  new URL(
    "../skills/workflow-authoring/references/sdk.md",
    import.meta.resolve("#plugin"),
  ),
  "utf8",
);

function resultPayload(value: unknown) {
  try {
    const result = json.parse(value ?? null);
    return result !== null &&
      typeof result === "object" &&
      !Array.isArray(result)
      ? result
      : { result };
  } catch (cause) {
    throw new Error("Workflow result must be a JSON value", { cause });
  }
}

function errorMessage(error: unknown): string {
  try {
    if (error instanceof SuppressedError) {
      return `${errorMessage(error.suppressed)}\nCleanup failed: ${errorMessage(error.error)}`;
    }
    return String(error instanceof Error ? error.message : error);
  } catch {
    return "Workflow failed";
  }
}

function reply(payload: object, isError = false): CallToolResult {
  return {
    structuredContent: payload,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isError && { isError }),
  };
}

function failure(error: unknown) {
  return reply({ error: errorMessage(error) }, true);
}

export function createServerFactory(
  catalog: WorkflowCatalog,
  runtime: ReturnType<typeof createRuntime>,
) {
  return ({ era }: McpRequestContext) => {
    const calls = createInteractions(era, failure);
    const store = era === "modern" ? new InMemoryTaskStore() : undefined;
    const tasks =
      store &&
      new TasksExtension(store, {
        defaultTtlMs: null,
        defaultPollIntervalMs: 250,
      });
    const { server } = new McpServer(
      { name: plugin.name, version: plugin.version },
      {
        instructions,
        extensions: tasks ? [tasks] : [],
        requestState: { verify: calls.verify },
      },
    );
    server.registerCapabilities({
      tools: { listChanged: true },
      resources: { listChanged: true },
    });
    if (era === "legacy") calls.bindLegacy(server);
    const unsubscribe = catalog.subscribe(async ({ tools, resources }) => {
      await Promise.all([
        tools && server.sendToolListChanged(),
        resources && server.sendResourceListChanged(),
      ]);
    });
    server.onclose = () => {
      unsubscribe();
      calls.close();
      store?.close();
    };
    server.setRequestHandler("resources/list", () => ({
      resources: [guide, ...catalog.resources],
    }));
    server.setRequestHandler("resources/templates/list", () => ({
      resourceTemplates: [],
    }));
    server.setRequestHandler("resources/read", ({ params: { uri } }) => {
      const content =
        uri === guide.uri
          ? { uri, mimeType: guide.mimeType, text: guideText }
          : catalog.contents.get(uri);
      if (!content) throw new ResourceNotFoundError(uri);
      return { contents: [content] };
    });
    server.setRequestHandler("tools/list", () => ({ tools: catalog.tools }));
    server.setRequestHandler("tools/call", async ({ params }, ctx) => {
      const { mcpReq } = ctx;
      mcpReq.signal.throwIfAborted();
      const continuation = calls.resume(params, mcpReq);
      if (continuation) return continuation;
      const workflow = catalog.workflows.get(params.name);
      if (!workflow) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `Unknown workflow: ${params.name}`,
        );
      }
      const execute = async (
        signal: AbortSignal,
        interactions: Interactions,
      ) => {
        const value = await runtime.run(
          workflow,
          structuredClone(params.arguments ?? {}),
          signal,
          interactions,
        );
        return reply(resultPayload(value));
      };
      if (!tasks || !store || !declaresTasksExtension(ctx))
        return calls.start(server, params, mcpReq, execute);

      const task = await tasks.create(ctx);
      if (mcpReq.signal.aborted) {
        await store.cancel(task.taskId);
        mcpReq.signal.throwIfAborted();
      }
      const handle = store.handle(task.taskId);
      const run = new AbortController();
      const stop = addAbortListener(handle.signal, () => run.abort());
      void execute(run.signal, taskInteractions(mcpReq, handle, store))
        .catch(failure)
        .then(handle.complete)
        .finally(() => stop[Symbol.dispose]())
        .catch(() =>
          server.onerror?.(new Error("Failed to complete workflow task")),
        );
      return task;
    });
    return server;
  };
}
