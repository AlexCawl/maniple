import { addAbortListener } from "node:events";
import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import plugin from "#plugin" with { type: "json" };
import type { createRuntime } from "../runtime/runtime.ts";
import type { WorkflowMetadata } from "../sdk/workflow.ts";
import type { WorkflowRegistry } from "./discovery.ts";

const objectSchema = z.looseObject({ type: z.literal("object") });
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

function reply(payload: object, isError = false): CallToolResult {
  return {
    structuredContent: payload,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isError && { isError }),
  };
}

export function createServerFactory(
  workflows: WorkflowRegistry,
  runtime: ReturnType<typeof createRuntime>,
) {
  const tools = Array.from(workflows.values(), (workflow) =>
    toTool(workflow.meta),
  );
  return () => {
    const server = new Server(
      { name: plugin.name, version: plugin.version },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler("tools/list", () => ({ tools }));
    server.setRequestHandler(
      "tools/call",
      async ({ params: { name, arguments: args } }, { mcpReq }) => {
        const workflow = workflows.get(name);
        if (!workflow) {
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            `Unknown workflow: ${name}`,
          );
        }
        mcpReq.signal.throwIfAborted();
        const request = new AbortController();
        // MCP cancellation reasons can be strings. SDK callers expect AbortError.
        const cancellation = addAbortListener(mcpReq.signal, () =>
          request.abort(),
        );
        try {
          const value = await runtime.run(workflow, args ?? {}, request.signal);
          return reply(resultPayload(value));
        } catch (error) {
          return reply({ error: errorMessage(error) }, true);
        } finally {
          cancellation[Symbol.dispose]();
        }
      },
    );
    return server;
  };
}
