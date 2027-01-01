import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { addAbortListener } from "node:events";
import { isDeepStrictEqual } from "node:util";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  inputRequired,
  inputResponse,
  isCallToolResult,
  ProtocolError,
  ProtocolErrorCode,
  type CallToolRequestParams,
  type CallToolResult,
  type ClientCapabilities,
  type InputRequiredResult,
  type McpRequestContext,
  type Server,
  type ServerContext,
} from "@modelcontextprotocol/server";
import type {
  InMemoryTaskStore,
  TaskHandle,
} from "@modelcontextprotocol/server/ext/tasks";
import type { Interactions } from "../runtime/scope.ts";
import { waitForResult } from "../runtime/timeout.ts";
import type { ElicitationRequest, FormAnswer } from "../sdk/interactions.ts";

type Request = ServerContext["mcpReq"];
type Round = CallToolResult | InputRequiredResult;
type Question = {
  name: string;
  args: unknown;
  client: unknown;
  mode: "form" | "url";
  resume(request: Request, answer: FormAnswer): Promise<Round>;
};

function envelope(request: Request):
  | {
      [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities;
      [CLIENT_INFO_META_KEY]?: unknown;
    }
  | undefined {
  return request.envelope;
}

function invalidContinuation(): never {
  throw new ProtocolError(
    ProtocolErrorCode.InvalidParams,
    "Invalid elicitation continuation",
  );
}

function inputRequest(
  prompt: ElicitationRequest,
  capabilities?: ClientCapabilities,
) {
  const modes = capabilities?.elicitation;
  if (prompt.url !== undefined) {
    if (!modes?.url) throw new Error("Client does not support URL elicitation");
    return inputRequired.elicitUrl(prompt);
  }
  if (!modes || (!modes.form && modes.url))
    throw new Error("Client does not support form elicitation");
  return inputRequired.elicit(prompt);
}

function readAnswer(
  answers: Record<string, unknown>,
  id: string,
  mode: Question["mode"],
): FormAnswer {
  const answer = inputResponse(answers, id);
  if (answer.kind !== "elicit") invalidContinuation();
  // inputResponse drops non-object content, which must not become an empty confirmation.
  const { action } = answer;
  return mode === "form" && action === "accept"
    ? { action, content: (answers[id] as { content?: unknown }).content }
    : { action };
}

export function taskInteractions(
  request: Request,
  handle: TaskHandle,
  store: InMemoryTaskStore,
): Interactions {
  const capabilities = envelope(request)?.[CLIENT_CAPABILITIES_META_KEY];
  return {
    progress({ progress, total, message }, signal) {
      signal.throwIfAborted();
      const step =
        total === undefined ? String(progress) : `${progress}/${total}`;
      return handle.status(message ? `${step} ${message}` : step);
    },
    async elicit(prompt, signal) {
      signal.throwIfAborted();
      const id = randomUUID();
      const input = inputRequest(prompt, capabilities);
      try {
        const answers = await waitForResult(
          handle.requireInput({ [id]: input }),
          signal,
          "reject",
        );
        signal.throwIfAborted();
        return readAnswer(
          answers,
          id,
          prompt.url === undefined ? "form" : "url",
        );
      } finally {
        // A nested deadline can close this question while the task stays live.
        if (signal.aborted && !handle.signal.aborted)
          await store.update(handle.taskId, { [id]: { action: "cancel" } });
      }
    },
  };
}

export function createInteractions(
  era: McpRequestContext["era"],
  failure: (error: unknown) => CallToolResult,
) {
  const connection = new AbortController();
  const key = randomBytes(32);
  const pending = new Map<string, Question>();
  const legacy = new WeakMap<AbortSignal, (result: CallToolResult) => void>();

  function sign(id: string) {
    return createHmac("sha256", key).update(id).digest("base64url");
  }

  function verify(state: string, { mcpReq }: ServerContext) {
    const ids = Object.keys(mcpReq.inputResponses ?? {});
    const [id] = ids;
    if (
      ids.length !== 1 ||
      mcpReq.droppedInputResponseKeys?.length ||
      !pending.has(id)
    )
      invalidContinuation();
    const expected = Buffer.from(sign(id));
    const actual = Buffer.from(state);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      invalidContinuation();
    return id;
  }

  function resume(params: CallToolRequestParams, request: Request) {
    const id = request.requestState<string>();
    const answers = request.inputResponses;
    if (id === undefined && answers === undefined) return;
    if (!id || !answers) invalidContinuation();
    const question = pending.get(id);
    if (
      !question ||
      question.name !== params.name ||
      !isDeepStrictEqual(question.args, params.arguments) ||
      !isDeepStrictEqual(
        question.client,
        envelope(request)?.[CLIENT_INFO_META_KEY],
      )
    )
      invalidContinuation();

    const answer = readAnswer(answers, id, question.mode);
    pending.delete(id);
    return question.resume(request, answer);
  }

  function start(
    server: Server,
    { name, arguments: args }: CallToolRequestParams,
    first: Request,
    execute: (
      signal: AbortSignal,
      interactions: Interactions,
    ) => Promise<CallToolResult>,
  ) {
    const finishLegacy = legacy.get(first.signal);
    const run = new AbortController();
    const cancel = () => run.abort();
    let active: Request | undefined = first;
    let cancellation = addAbortListener(first.signal, cancel);
    let response: PromiseWithResolvers<Round> | undefined =
      Promise.withResolvers<Round>();
    const result = response.promise;
    let previous: number | undefined;

    async function ask(prompt: ElicitationRequest, signal: AbortSignal) {
      signal.throwIfAborted();
      if (!active || !response)
        throw new Error("No active request for elicitation");
      const capabilities =
        era === "modern"
          ? envelope(active)?.[CLIENT_CAPABILITIES_META_KEY]
          : server.getClientCapabilities();
      const id = randomUUID();
      const question = inputRequired({
        inputRequests: { [id]: inputRequest(prompt, capabilities) },
        requestState: sign(id),
      });
      const progressToken = active._meta?.progressToken;
      const answer = Promise.withResolvers<FormAnswer>();
      pending.set(id, {
        name,
        args,
        client: envelope(active)?.[CLIENT_INFO_META_KEY],
        mode: prompt.url === undefined ? "form" : "url",
        resume(request, value) {
          if (era === "modern") {
            active = request;
            if (request._meta?.progressToken !== progressToken)
              previous = undefined;
            cancellation = addAbortListener(request.signal, cancel);
          }
          response = Promise.withResolvers<Round>();
          answer.resolve(value);
          return response.promise;
        },
      });
      const aborted = addAbortListener(signal, () => {
        pending.delete(id);
        answer.reject(signal.reason);
      });
      if (era === "modern") {
        cancellation[Symbol.dispose]();
        active = undefined;
      }
      response.resolve(question);
      response = undefined;
      return answer.promise.finally(() => aborted[Symbol.dispose]());
    }

    const signal = AbortSignal.any([connection.signal, run.signal]);
    const interactions: Interactions = {
      async progress(update, signal) {
        signal.throwIfAborted();
        const progressToken = active?._meta?.progressToken;
        if (!active || progressToken === undefined) return;
        if (previous !== undefined && update.progress <= previous)
          throw new Error("Progress must increase");
        previous = update.progress;
        await active.notify({
          method: "notifications/progress",
          params: { progressToken, ...update },
        });
      },
      elicit: ask,
    };
    void execute(signal, interactions)
      .catch(failure)
      .then((value) => {
        cancellation[Symbol.dispose]();
        if (response) response.resolve(value);
        else finishLegacy?.(value);
      });
    return result;
  }

  function bindLegacy(server: Server) {
    // The shim can fail without re-entry, or still be awaiting input when the run ends.
    server.use("tools/call", async (request, ctx, next) => {
      if (
        ctx.mcpReq.requestState() !== undefined ||
        ctx.mcpReq.inputResponses !== undefined
      )
        invalidContinuation();
      const stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, ctx.mcpReq.signal]);
      const done = Promise.withResolvers<CallToolResult>();
      legacy.set(signal, done.resolve);
      try {
        const result = await Promise.race([
          next(request, { ...ctx, mcpReq: { ...ctx.mcpReq, signal } }),
          done.promise,
        ]);
        if (
          isCallToolResult(result) &&
          result.isError &&
          !result.structuredContent &&
          result.content[0]?.type === "text"
        )
          return failure(result.content[0].text);
        return result;
      } finally {
        stop.abort();
        legacy.delete(signal);
      }
    });
  }

  return { verify, resume, start, bindLegacy, close: () => connection.abort() };
}
