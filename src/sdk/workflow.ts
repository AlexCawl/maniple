import type { z } from "zod";
import { currentRun } from "../runtime/runtime.ts";

export interface WorkflowMetadata<Schema extends z.ZodType = z.ZodType> {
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
  const { name, description, input, run } = definition;
  const meta = Object.freeze({
    name,
    description,
    input,
  });

  async function execute(value: z.input<Schema>): Promise<Awaited<Result>> {
    const signal = currentRun()?.signal;
    signal?.throwIfAborted();
    const parsed = await input.parseAsync(value);
    signal?.throwIfAborted();
    const result = await run(parsed);
    signal?.throwIfAborted();
    return result;
  }

  return Object.freeze(Object.assign(execute, { meta }));
}
