import { addAbortListener } from "node:events";
import { z } from "zod";
import type {
  CommandApproval,
  HarnessSession,
  HarnessTurn,
} from "../harnesses/harness.ts";
import { requestInput } from "./elicitation.ts";
import {
  checkActive,
  currentInteractions,
  currentRun,
  currentSignal,
  trackOperation,
} from "./scope.ts";
import {
  deadline,
  TimeoutError,
  type TimeoutOptions,
  waitForResult,
  withDeadline,
} from "./timeout.ts";

export type TurnRequest =
  | string
  | {
      prompt: string;
      outputSchema: object;
      parse(text: string): Promise<unknown>;
    };

export type ManagedSession = ReturnType<typeof manageSession>;

function activeRun() {
  checkActive();
  const run = currentRun();
  if (!run) throw new Error("Agent calls require an active workflow run");
  return run;
}

function commandApproval(turn: AbortSignal): CommandApproval | undefined {
  // Capture the caller before a shared harness dispatches the request.
  const interactions = currentInteractions();
  if (!interactions?.receiver.elicit) return;
  return {
    signal: AbortSignal.any([turn, interactions.signal]),
    async confirm(message, signal) {
      const answer = await requestInput(
        {
          message,
          requestedSchema: z.object({}),
        },
        { ...interactions, signal },
      );
      return answer.action === "accept";
    },
  };
}

async function finishTurn(
  turn: HarnessTurn,
  request: TurnRequest,
  signal: AbortSignal,
) {
  const listener = addAbortListener(signal, () => {
    // Keep waiting for the actual turn outcome if the interrupt RPC fails.
    void turn.interrupt().catch(() => {});
  });
  let reply: string;
  try {
    reply = await turn.result;
  } finally {
    listener[Symbol.dispose]();
  }
  signal.throwIfAborted();
  if (typeof request === "string") return reply;
  const result = await waitForResult(request.parse(reply), signal, "reject");
  signal.throwIfAborted();
  return result;
}

export function manageSession(handle: HarnessSession, owner?: AbortSignal) {
  let active:
    | { turn: HarnessTurn; result: Promise<unknown>; signal: AbortSignal }
    | undefined;
  let closing: Promise<void> | undefined;

  async function run(request: TurnRequest, { timeoutMs }: TimeoutOptions = {}) {
    checkActive();
    if (closing) throw new Error("Session is closed");
    if (active) throw new Error("Session already has an active turn");
    const caller = currentSignal();
    const parent =
      owner && caller && owner !== caller
        ? AbortSignal.any([owner, caller])
        : (owner ?? caller);
    using limit = deadline("session.run()", timeoutMs, parent);
    const { signal } = limit;
    const { prompt, outputSchema } =
      typeof request === "string" ? { prompt: request } : request;
    const turn = handle.startTurn(
      prompt,
      outputSchema,
      commandApproval(signal),
    );
    const result = finishTurn(turn, request, signal).finally(() => {
      active = undefined;
    });
    active = { turn, result, signal };
    return await waitForResult(result, signal);
  }

  async function releaseSession() {
    const release = () => handle.close();
    const pending = active ? active.result.then(release, release) : release();
    const stop = active?.signal ?? owner;
    if (!stop) return pending;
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

  function interrupt() {
    return active?.turn.interrupt() ?? Promise.resolve();
  }

  // An explicit close reports its own error. Cleanup only waits for it.
  function dispose() {
    return closing ? closing.catch(() => {}) : close();
  }

  return { run, interrupt, close, dispose };
}

export function runAgent(request: TurnRequest, { timeoutMs }: TimeoutOptions) {
  return trackOperation(
    withDeadline("agent()", timeoutMs, currentSignal(), async (signal) => {
      const session = await activeRun().createSession(signal);
      let reply;
      try {
        reply = await session.run(request);
      } catch (error) {
        // Preserve the original failure.
        await session.close().catch(() => {});
        signal.throwIfAborted();
        throw error;
      }
      await session.close();
      signal.throwIfAborted();
      return reply;
    }),
  );
}

export function openSession({ timeoutMs }: TimeoutOptions) {
  return trackOperation(
    withDeadline("session()", timeoutMs, currentSignal(), async (opening) => {
      const scope = activeRun();
      const session = await scope.createSession(currentSignal());
      if (opening.aborted || scope.sessions.disposed) {
        await session.close();
        opening.throwIfAborted();
        throw new Error("Workflow run has ended");
      }
      scope.sessions.defer(session.dispose);
      return session;
    }),
  );
}
