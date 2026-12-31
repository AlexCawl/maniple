/// <reference lib="esnext.disposable" preserve="true" />

import { addAbortListener } from "node:events";
import type { z } from "zod";
import type { HarnessSession } from "../harnesses/harness.ts";
import {
  currentRun,
  currentSignal,
  trackOperation,
} from "../runtime/runtime.ts";
import {
  deadline,
  TimeoutError,
  type TimeoutOptions,
  waitForResult,
  withDeadline,
} from "../runtime/timeout.ts";

interface StructuredPrompt<Schema extends z.ZodType = z.ZodType> {
  prompt: string;
  output: Schema;
}

export type AgentCall = typeof agent;

export interface Session extends AsyncDisposable {
  readonly run: AgentCall;
  close(): Promise<void>;
}

function activeRun() {
  const context = currentRun();
  if (!context) throw new Error("Agent calls require an active workflow run");
  context.signal.throwIfAborted();
  if (context.sessions.disposed) throw new Error("Workflow run has ended");
  return context;
}

async function turn(
  handle: HarnessSession,
  request: string | StructuredPrompt,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const listener = addAbortListener(signal, () => {
    // Keep waiting for the actual turn outcome if the interrupt RPC fails.
    void handle.interrupt().catch(() => {});
  });
  let reply: string;
  try {
    reply =
      typeof request === "string"
        ? await handle.run(request)
        : await handle.run(request.prompt, request.output);
  } finally {
    listener[Symbol.dispose]();
  }
  signal.throwIfAborted();
  if (typeof request === "string") return reply;
  const result = await waitForResult(
    request.output.parseAsync(JSON.parse(reply)),
    signal,
  );
  signal.throwIfAborted();
  return result;
}

export function agent(
  prompt: string,
  options?: TimeoutOptions,
): Promise<string>;
export function agent<S extends z.ZodType>(
  request: StructuredPrompt<S>,
  options?: TimeoutOptions,
): Promise<z.output<S>>;
export function agent(
  request: string | StructuredPrompt,
  { timeoutMs }: TimeoutOptions = {},
) {
  return trackOperation(
    withDeadline("agent()", timeoutMs, currentSignal(), async (signal) => {
      const handle = await activeRun().createSession();
      let reply;
      try {
        activeRun();
        reply = await turn(handle, request, signal);
      } catch (error) {
        try {
          await handle.close();
        } catch {
          // Preserve the original failure.
        }
        signal.throwIfAborted();
        throw error;
      }
      await handle.close();
      signal.throwIfAborted();
      return reply;
    }),
  );
}

export function session({ timeoutMs }: TimeoutOptions = {}): Promise<Session> {
  return trackOperation(
    withDeadline("session()", timeoutMs, currentSignal(), openSession),
  );
}

async function openSession(opening: AbortSignal): Promise<Session> {
  const { createSession, signal, sessions } = activeRun();
  const handle = await createSession();
  if (opening.aborted || sessions.disposed) {
    await handle.close();
    opening.throwIfAborted();
    throw new Error("Workflow run has ended");
  }

  let active: { result: Promise<unknown>; signal: AbortSignal } | undefined;
  let closing: Promise<void> | undefined;

  function run(prompt: string, options?: TimeoutOptions): Promise<string>;
  function run<S extends z.ZodType>(
    request: StructuredPrompt<S>,
    options?: TimeoutOptions,
  ): Promise<z.output<S>>;
  async function run(
    request: string | StructuredPrompt,
    options: TimeoutOptions = {},
  ) {
    if (closing) throw new Error("Session is closed");
    if (active) throw new Error("Session already has an active turn");
    const caller = currentSignal();
    const parent =
      caller && caller !== signal ? AbortSignal.any([signal, caller]) : signal;
    using limit = deadline("session.run()", options.timeoutMs, parent);
    const result = turn(handle, request, limit.signal).finally(() => {
      active = undefined;
    });
    active = { result, signal: limit.signal };
    return await waitForResult(result, limit.signal);
  }

  async function releaseSession() {
    const release = () => handle.close();
    const pending = active ? active.result.then(release, release) : release();
    const stop = active?.signal ?? signal;
    try {
      await waitForResult(pending, stop);
    } catch (error) {
      // The pending release still closes the handle when a late turn settles.
      if (error !== stop.reason || !(error instanceof TimeoutError))
        throw error;
    }
  }

  function close() {
    return (closing ??= releaseSession());
  }

  // An explicit close reports its own error. Cleanup only waits for it.
  sessions.defer(() => (closing ? closing.catch(() => {}) : close()));
  return { run, close, [Symbol.asyncDispose]: close };
}
