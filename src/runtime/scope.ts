import { AsyncLocalStorage } from "node:async_hooks";
import type { ManagedSession } from "./session.ts";
import { waitForResult, withDeadline, type TimeoutOptions } from "./timeout.ts";

export interface Project {
  readonly cwd: string;
  readonly createSession: (owner?: AbortSignal) => Promise<ManagedSession>;
}

interface RunScope extends Project {
  readonly sessions: AsyncDisposableStack;
  readonly pending: Set<Promise<unknown>>;
}

interface Context extends TimeoutOptions {
  readonly run?: RunScope;
  readonly signal: AbortSignal;
}

export type WorkflowLimit = TimeoutOptions & { readonly name: string };
const contexts = new AsyncLocalStorage<Context>();

export function currentRun() {
  return contexts.getStore()?.run;
}

export function currentSignal() {
  return contexts.getStore()?.signal;
}

export function checkActive() {
  currentSignal()?.throwIfAborted();
  if (currentRun()?.sessions.disposed)
    throw new Error("Workflow run has ended");
}

export function trackOperation<T>(operation: Promise<T>): Promise<T> {
  const pending = currentRun()?.pending;
  if (pending) {
    pending.add(operation);
    const remove = () => pending.delete(operation);
    operation.then(remove, remove);
  }
  return operation;
}

export async function inWorkflow<T>(
  meta: WorkflowLimit | undefined,
  work: () => Promise<T>,
): Promise<T> {
  checkActive();
  const parent = contexts.getStore();
  if (meta?.timeoutMs === undefined) return work();
  const ms = meta.timeoutMs;
  if (parent?.timeoutMs !== undefined && parent.timeoutMs <= ms) return work();
  return withDeadline(`Workflow "${meta.name}"`, ms, parent?.signal, (signal) =>
    contexts.run({ ...parent, signal, timeoutMs: ms }, work),
  );
}

export function runInScope<T>(
  project: Project,
  meta: WorkflowLimit | undefined,
  parent: AbortSignal,
  work: () => Promise<T>,
) {
  async function execute() {
    const context = contexts.getStore()!;
    const failure = new AbortController();
    const signal = AbortSignal.any([context.signal, failure.signal]);
    const pending = new Set<Promise<unknown>>();
    await using sessions = new AsyncDisposableStack();
    sessions.defer(async () => {
      // Promise.all can reject while other commands or one-shot calls still close.
      await Promise.allSettled(pending);
    });
    const run = { ...project, sessions, pending };
    try {
      // Start disposal even when the handler itself never settles.
      const result = await waitForResult(
        contexts.run({ ...context, run, signal }, work),
        signal,
        "reject",
      );
      signal.throwIfAborted();
      return result;
    } catch (error) {
      failure.abort();
      throw error;
    }
  }

  // Keep the entry workflow's deadline active through automatic disposal.
  return contexts.run({ signal: parent }, () => inWorkflow(meta, execute));
}
