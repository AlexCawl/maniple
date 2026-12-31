import type { z } from "zod";
import { checkActive, inWorkflow } from "../runtime/scope.ts";
import { validateTimeout, type TimeoutOptions } from "../runtime/timeout.ts";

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

  function invoke(value: z.input<Schema>): Promise<Awaited<Result>> {
    return inWorkflow(meta, async (): Promise<Awaited<Result>> => {
      const parsed = await input.parseAsync(value);
      checkActive();
      const result = await run(parsed);
      checkActive();
      return result;
    });
  }

  return Object.freeze(Object.assign(invoke, { meta }));
}
