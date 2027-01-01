import { z } from "zod";
import { checkActive, inWorkflow } from "../runtime/scope.ts";
import { validateTimeout, type TimeoutOptions } from "../runtime/timeout.ts";

export const toolDetails = z.object({
  title: z.string().regex(/\S/).optional(),
  annotations: z
    .partialRecord(
      z.enum([
        "readOnlyHint",
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
      ]),
      z.boolean(),
    )
    .readonly()
    .optional(),
});

export type WorkflowMetadata<
  Schema extends z.ZodType = z.ZodType,
  Output extends z.ZodType | undefined = z.ZodType | undefined,
> = TimeoutOptions &
  Readonly<z.output<typeof toolDetails>> & {
    readonly name: string;
    readonly description: string;
    readonly input: Schema;
  } & (Output extends z.ZodType
    ? { readonly output: Output }
    : { readonly output?: never });

export interface Workflow<
  Schema extends z.ZodType,
  Result,
  Output extends z.ZodType | undefined = z.ZodType | undefined,
> {
  (input: z.input<Schema>): Promise<Result>;
  readonly meta: WorkflowMetadata<Schema, Output>;
}

export function workflow<Schema extends z.ZodType, Output extends z.ZodType>(
  definition: WorkflowMetadata<Schema, Output> & {
    run: (
      input: z.output<Schema>,
    ) => z.input<Output> | Promise<z.input<Output>>;
  },
): Workflow<Schema, z.output<Output>, Output>;
export function workflow<Schema extends z.ZodType, Result>(
  definition: WorkflowMetadata<Schema, undefined> & {
    run: (input: z.output<Schema>) => Result;
  },
): Workflow<Schema, Awaited<Result>, undefined>;
export function workflow<Schema extends z.ZodType>(
  definition: WorkflowMetadata<Schema> & {
    run: (input: z.output<Schema>) => unknown;
  },
): Workflow<Schema, unknown> {
  const { name, description, input, output, run, timeoutMs } = definition;
  validateTimeout(timeoutMs);
  const meta = Object.freeze({
    name,
    description,
    input,
    ...toolDetails.parse(definition),
    ...(output !== undefined && { output }),
    ...(timeoutMs !== undefined && { timeoutMs }),
  });

  function invoke(value: z.input<Schema>) {
    return inWorkflow(meta, async () => {
      const parsed = await input.parseAsync(value);
      checkActive();
      const result = await run(parsed);
      checkActive();
      if (output === undefined) return result;
      const validated = await output.parseAsync(result);
      checkActive();
      return validated;
    });
  }

  return Object.freeze(Object.assign(invoke, { meta }));
}
