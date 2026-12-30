import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { createRuntime } from "./runtime.ts";

const json = z.json();

type FinishedRun =
  | { status: "cancelled" }
  | { status: "completed"; result: z.infer<typeof json> }
  | { status: "failed"; error: string };

type RunState = { status: "running" | "cancelling" } | FinishedRun;

export type RunRegistry = ReturnType<typeof createRunRegistry>;

function snapshot(value: unknown) {
  try {
    return json.parse(value ?? null);
  } catch (cause) {
    throw new Error("Workflow result must be a JSON value", { cause });
  }
}

function errorMessage(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return "Workflow failed";
  }
}

export function createRunRegistry(runtime: ReturnType<typeof createRuntime>) {
  const runs = new Map<string, AbortController | FinishedRun>();

  function get(runId: string): RunState | undefined {
    const run = runs.get(runId);
    if (run instanceof AbortController) {
      return { status: run.signal.aborted ? "cancelling" : "running" };
    }
    return run;
  }

  return {
    start<Input>(
      workflow: (input: Input) => Promise<unknown>,
      input: NoInfer<Input>,
    ): string {
      const runId = randomUUID();
      const controller = new AbortController();
      const { signal } = controller;
      runs.set(runId, controller);

      // Let the caller send the ID before validation or synchronous workflow code.
      setImmediate(async () => {
        try {
          const value = await runtime.run(workflow, input, signal);
          signal.throwIfAborted();
          runs.set(runId, { status: "completed", result: snapshot(value) });
        } catch (error) {
          runs.set(
            runId,
            signal.aborted
              ? { status: "cancelled" }
              : { status: "failed", error: errorMessage(error) },
          );
        }
      });
      return runId;
    },
    get,
    cancel(runId: string) {
      const run = runs.get(runId);
      if (run instanceof AbortController) run.abort();
      return get(runId);
    },
  };
}
