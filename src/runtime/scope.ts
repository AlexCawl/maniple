import { AsyncLocalStorage } from "node:async_hooks";
import type {
  ElicitationRequest,
  FormAnswer,
  ProgressUpdate,
} from "../sdk/interactions.ts";
import type { ManagedSession } from "./session.ts";
import { waitForResult, withDeadline, type TimeoutOptions } from "./timeout.ts";

export interface Project {
  readonly cwd: string;
  readonly createSession: (owner?: AbortSignal) => Promise<ManagedSession>;
}

export interface Interactions {
  progress?(update: ProgressUpdate, signal: AbortSignal): Promise<void>;
  elicit?(
    request: ElicitationRequest,
    signal: AbortSignal,
  ): Promise<FormAnswer>;
}

export interface InteractionContext {
  readonly receiver: Interactions;
  readonly signal: AbortSignal;
  readonly questions: { next: Promise<void> };
}

interface RunScope extends Project {
  readonly sessions: AsyncDisposableStack;
  readonly pending: Set<Promise<unknown>>;
}

interface Context extends TimeoutOptions {
  readonly run?: RunScope;
  readonly signal: AbortSignal;
  readonly interactions?: InteractionContext;
}

export type WorkflowLimit = TimeoutOptions & { readonly name: string };
const contexts = new AsyncLocalStorage<Context>();

export function currentRun() {
  return contexts.getStore()?.run;
}

export function currentSignal() {
  return contexts.getStore()?.signal;
}

export function currentInteractions() {
  return contexts.getStore()?.interactions;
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

async function invoke<T>(
  context: Context,
  work: () => Promise<T>,
  receiver = context.interactions?.receiver,
) {
  if (!receiver) return contexts.run(context, work);
  // A forgotten question cannot outlive its handler, even on success.
  const end = new AbortController();
  const signals = [context.signal, end.signal];
  if (context.interactions) signals.push(context.interactions.signal);
  const interactions = {
    receiver,
    signal: AbortSignal.any(signals),
    questions: context.interactions?.questions ?? { next: Promise.resolve() },
  };
  try {
    return await contexts.run({ ...context, interactions }, work);
  } finally {
    end.abort();
  }
}

export async function inWorkflow<T>(
  meta: WorkflowLimit | undefined,
  work: () => Promise<T>,
): Promise<T> {
  checkActive();
  const parent = contexts.getStore();
  if (
    meta?.timeoutMs === undefined ||
    (parent?.timeoutMs !== undefined && parent.timeoutMs <= meta.timeoutMs)
  ) {
    return parent?.interactions ? invoke(parent, work) : work();
  }
  const ms = meta.timeoutMs;
  return withDeadline(`Workflow "${meta.name}"`, ms, parent?.signal, (signal) =>
    invoke({ ...parent, signal, timeoutMs: ms }, work),
  );
}

export function runInScope<T>(
  project: Project,
  meta: WorkflowLimit | undefined,
  parent: AbortSignal,
  work: () => Promise<T>,
  interactions?: Interactions,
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
        invoke({ ...context, run, signal }, work, interactions),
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
