import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type CallToolResult,
  type McpRequestContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import plugin from "#plugin" with { type: "json" };
import type { createRuntime } from "../runtime/runtime.ts";
import type { WorkflowCatalog } from "./catalog.ts";
import { createInteractions } from "./interactions.ts";

const json = z.json();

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

export function createServerFactory(
  catalog: WorkflowCatalog,
  runtime: ReturnType<typeof createRuntime>,
) {
  return ({ era }: McpRequestContext) => {
    const calls = createInteractions(era, (error) =>
      reply({ error: errorMessage(error) }, true),
    );
    const server = new Server(
      { name: plugin.name, version: plugin.version },
      {
        capabilities: { tools: { listChanged: true } },
        requestState: { verify: calls.verify },
      },
    );
    if (era === "legacy") calls.bindLegacy(server);
    const unsubscribe = catalog.subscribe(() => server.sendToolListChanged());
    server.onclose = () => {
      unsubscribe();
      calls.close();
    };
    server.setRequestHandler("tools/list", () => ({ tools: catalog.tools }));
    server.setRequestHandler("tools/call", ({ params }, { mcpReq }) => {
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
      return calls.start(
        server,
        params,
        mcpReq,
        async (signal, interactions) => {
          const value = await runtime.run(
            workflow,
            structuredClone(params.arguments ?? {}),
            signal,
            interactions,
          );
          return reply(resultPayload(value));
        },
      );
    });
    return server;
  };
}
