import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import type { Harness, HarnessSession } from "../harnesses/harness.ts";
import { waitForResult, withDeadline, type TimeoutOptions } from "./timeout.ts";

type Runnable<Input, Result> = ((input: Input) => Promise<Result>) & {
  readonly meta?: TimeoutOptions & { readonly name: string };
};

interface Run {
  readonly entry: Runnable<never, unknown>;
  readonly cwd: string;
  readonly createSession: () => Promise<HarnessSession>;
  readonly sessions: AsyncDisposableStack;
  readonly pending: Set<Promise<unknown>>;
  readonly signal: AbortSignal;
}

const runs = new AsyncLocalStorage<Run | Pick<Run, "signal">>();

export function currentRun() {
  const scope = runs.getStore();
  return scope && "sessions" in scope ? scope : undefined;
}

export function currentSignal() {
  return runs.getStore()?.signal;
}

export function withSignal<T>(signal: AbortSignal, work: () => Promise<T>) {
  return runs.run({ ...currentRun(), signal }, work);
}

export async function trackOperation<T>(operation: Promise<T>): Promise<T> {
  const pending = currentRun()?.pending;
  pending?.add(operation);
  try {
    return await operation;
  } finally {
    pending?.delete(operation);
  }
}

export function createRuntime(options: { cwd: string; harness: Harness }) {
  const cwd = resolve(options.cwd);
  const { harness } = options;

  const project = {
    cwd,
    createSession: () => harness.createSession({ cwd }),
  };

  async function run<Input, Result>(
    workflow: Runnable<Input, Result>,
    input: NoInfer<Input>,
    parent: AbortSignal = new AbortController().signal,
  ): Promise<Result> {
    async function execute(signal: AbortSignal) {
      signal.throwIfAborted();
      const pending = new Set<Promise<unknown>>();
      await using sessions = new AsyncDisposableStack();
      sessions.defer(async () => {
        // Promise.all can reject while other commands or one-shot calls still close.
        if (signal.aborted) await Promise.allSettled(pending);
      });
      const work = runs.run(
        { ...project, entry: workflow, signal, sessions, pending },
        workflow,
        input,
      );
      // Start disposal even when the handler itself never settles.
      return await waitForResult(work, signal);
    }

    // Keep the entry workflow's deadline active through automatic disposal.
    const meta = workflow.meta;
    if (meta?.timeoutMs === undefined) return execute(parent);
    return withDeadline(
      `Workflow "${meta.name}"`,
      meta.timeoutMs,
      parent,
      execute,
    );
  }

  return { ...project, run } as const;
}
