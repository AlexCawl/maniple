import { resolve } from "node:path";
import type { Harness } from "../harnesses/harness.ts";
import { manageSession } from "./session.ts";
import { runInScope, type Interactions, type WorkflowLimit } from "./scope.ts";

type Runnable<Input, Result> = ((input: Input) => Promise<Result>) & {
  readonly meta?: WorkflowLimit;
};

export function createRuntime(options: { cwd: string; harness: Harness }) {
  const cwd = resolve(options.cwd);
  const { harness } = options;
  const project = {
    cwd,
    createSession: async (owner?: AbortSignal) =>
      manageSession(await harness.createSession({ cwd }), owner),
  };

  function run<Input, Result>(
    workflow: Runnable<Input, Result>,
    input: NoInfer<Input>,
    parent: AbortSignal = new AbortController().signal,
    interactions?: Interactions,
  ): Promise<Result> {
    return runInScope(
      project,
      workflow.meta,
      parent,
      () => workflow(input),
      interactions,
    );
  }

  return { ...project, run } as const;
}
