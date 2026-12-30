import type { z } from "zod";
import { currentRun, currentSignal, withSignal } from "../runtime/runtime.ts";
import {
  validateTimeout,
  withDeadline,
  type TimeoutOptions,
} from "../runtime/timeout.ts";

export interface WorkflowMetadata<
  Schema extends z.ZodType = z.ZodType,
> extends TimeoutOptions {
  readonly name: string;
  readonly description: string;
  readonly input: Schema;
}

export interface Workflow<Schema extends z.ZodType, Result> {
  (input: z.input<Schema>): Promise<Result>;
  readonly meta: WorkflowMetadata<Schema>;
}

export function workflow<Schema extends z.ZodType, Result>(
  definition: WorkflowMetadata<Schema> & {
    run: (input: z.output<Schema>) => Result;
  },
): Workflow<Schema, Awaited<Result>> {
  const { name, description, input, run, timeoutMs } = definition;
  validateTimeout(timeoutMs);
  const meta = Object.freeze({
    name,
    description,
    input,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });

  async function execute(value: z.input<Schema>): Promise<Awaited<Result>> {
    const signal = currentSignal();
    signal?.throwIfAborted();
    const parsed = await input.parseAsync(value);
    signal?.throwIfAborted();
    const result = await run(parsed);
    signal?.throwIfAborted();
    return result;
  }

  async function invoke(value: z.input<Schema>): Promise<Awaited<Result>> {
    if (timeoutMs === undefined || currentRun()?.entry === invoke)
      return execute(value);
    return withDeadline(
      `Workflow "${name}"`,
      timeoutMs,
      currentSignal(),
      (signal) => withSignal(signal, () => execute(value)),
    );
  }

  return Object.freeze(Object.assign(invoke, { meta }));
}
