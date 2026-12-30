/// <reference lib="esnext.disposable" preserve="true" />

import type { z } from "zod";
import type { HarnessSession } from "../harnesses/harness.ts";
import { currentRun, trackOperation } from "../runtime/runtime.ts";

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
  function interrupt() {
    // Keep waiting for the actual turn outcome if the interrupt RPC fails.
    void handle.interrupt().catch(() => {});
  }
  signal.addEventListener("abort", interrupt, { once: true });
  let reply: string;
  try {
    reply =
      typeof request === "string"
        ? await handle.run(request)
        : await handle.run(request.prompt, request.output);
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
  signal.throwIfAborted();
  if (typeof request === "string") return reply;
  const result = await request.output.parseAsync(JSON.parse(reply));
  signal.throwIfAborted();
  return result;
}

async function runAgent(
  request: string | StructuredPrompt,
  signal: AbortSignal,
) {
  const handle = await activeRun().createSession();
  try {
    activeRun();
    return await turn(handle, request, signal);
  } finally {
    await handle.close();
    signal.throwIfAborted();
  }
}

export function agent(prompt: string): Promise<string>;
export function agent<S extends z.ZodType>(
  request: StructuredPrompt<S>,
): Promise<z.output<S>>;
export async function agent(request: string | StructuredPrompt) {
  return await trackOperation(runAgent(request, activeRun().signal));
}

export async function session(): Promise<Session> {
  return await trackOperation(openSession(activeRun().signal));
}

async function openSession(opening: AbortSignal): Promise<Session> {
  const { createSession, signal, sessions } = activeRun();
  const handle = await createSession();
  if (opening.aborted || sessions.disposed) {
    await handle.close();
    opening.throwIfAborted();
    throw new Error("Workflow run has ended");
  }

  let active: Promise<unknown> | undefined;
  let closing: Promise<void> | undefined;

  function run(prompt: string): Promise<string>;
  function run<S extends z.ZodType>(
    request: StructuredPrompt<S>,
  ): Promise<z.output<S>>;
  async function run(request: string | StructuredPrompt) {
    if (closing) throw new Error("Session is closed");
    if (active) throw new Error("Session already has an active turn");
    const result = turn(handle, request, signal).finally(() => {
      active = undefined;
    });
    active = result;
    return await result;
  }

  async function releaseSession() {
    const release = () => handle.close();
    return active ? active.then(release, release) : release();
  }

  function close() {
    return (closing ??= releaseSession());
  }

  sessions.defer(() => {
    if (!closing || signal.aborted) return close();
  });
  return { run, close, [Symbol.asyncDispose]: close };
}
