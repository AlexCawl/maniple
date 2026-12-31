import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import plugin from "#plugin" with { type: "json" };
import type { RunRegistry } from "../runtime/runs.ts";
import type { WorkflowMetadata } from "../sdk/workflow.ts";
import type { WorkflowRegistry } from "./discovery.ts";

const objectSchema = z.looseObject({ type: z.literal("object") });
const runInput = z.strictObject({ runId: z.string().min(1) });
const getRun = {
  name: "maniple_get_run",
  description:
    "Get the status and result or error of a background workflow by runId.",
  input: runInput,
};
const cancelRun = {
  name: "maniple_cancel_run",
  description:
    "Request cancellation of a background workflow by runId and return its current state.",
  input: runInput,
};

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
  runs: RunRegistry,
) {
  for (const { name } of [getRun, cancelRun]) {
    if (workflows.has(name)) {
      throw new Error(`Workflow name "${name}" is reserved by Maniple`);
    }
  }
  const tools = Array.from(workflows.values(), (workflow) =>
    toTool(workflow.meta),
  );
  tools.push(toTool(getRun), toTool(cancelRun));
  return () => {
    const server = new Server(
      { name: plugin.name, version: plugin.version },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler("tools/list", () => ({ tools }));
    server.setRequestHandler(
      "tools/call",
      ({ params: { name, arguments: args } }) => {
        if (name === getRun.name || name === cancelRun.name) {
          const parsed = runInput.safeParse(args);
          if (!parsed.success) {
            return reply({ error: "Expected a nonempty runId string" }, true);
          }
          const { runId } = parsed.data;
          const state =
            name === cancelRun.name ? runs.cancel(runId) : runs.get(runId);
          if (!state) return reply({ error: `Unknown run ID: ${runId}` }, true);
          return reply(state);
        }

        const workflow = workflows.get(name);
        if (!workflow) {
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            `Unknown workflow: ${name}`,
          );
        }
        return reply({ runId: runs.start(workflow, args ?? {}) });
      },
    );
    return server;
  };
}
