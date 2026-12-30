import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import type { Harness, HarnessSession } from "../harnesses/harness.ts";

interface Run {
  readonly cwd: string;
  readonly createSession: () => Promise<HarnessSession>;
  readonly sessions: AsyncDisposableStack;
  readonly pending: Set<Promise<unknown>>;
  readonly signal: AbortSignal;
}

const runs = new AsyncLocalStorage<Run>();

export function currentRun() {
  return runs.getStore();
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
    workflow: (input: Input) => Promise<Result>,
    input: NoInfer<Input>,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<Result> {
    signal.throwIfAborted();
    const pending = new Set<Promise<unknown>>();
    await using sessions = new AsyncDisposableStack();
    sessions.defer(async () => {
      // Promise.all can reject while other commands or one-shot calls still close.
      if (signal.aborted) await Promise.allSettled(pending);
    });
    const work = runs.run(
      { ...project, signal, sessions, pending },
      workflow,
      input,
    );
    return await work;
  }

  return { ...project, run } as const;
}
