import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TimeoutError,
  workflow,
  z,
  type Workflow,
  type WorkflowMetadata,
} from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

const definition = {
  name: "check",
  description: "Check an issue",
  input: z.object({}),
};

test("a sync handler receives parsed values and returns a typed promise", async () => {
  const input = z.object({
    issue: z.string().trim(),
    strict: z.boolean().default(false),
  });
  const metadata: WorkflowMetadata<typeof input> = {
    name: "review",
    description: "Prepare review options",
    input,
  };
  const review = workflow({
    ...metadata,
    run({ issue, strict }) {
      return { issue, strict };
    },
  });

  const typed: Workflow<typeof input, { issue: string; strict: boolean }> =
    review;
  const exposed: WorkflowMetadata<typeof input> = typed.meta;
  assert.deepEqual(exposed, metadata);
  const result: Promise<{ issue: string; strict: boolean }> = typed({
    issue: " BUG-123 ",
  });
  assert.ok(result instanceof Promise);
  assert.deepEqual(await result, { issue: "BUG-123", strict: false });
});

test("the callable exposes immutable metadata and keeps the handler private", () => {
  const input = z.object({ issue: z.string() });
  const review = workflow({
    name: "review",
    description: "Review an issue",
    input,
    run: ({ issue }) => issue,
  });

  assert.equal(review.meta.name, "review");
  assert.equal(review.meta.description, "Review an issue");
  assert.equal(review.meta.input, input);
  assert.equal("output" in review.meta, false);
  assert.equal("title" in review.meta, false);
  assert.equal("annotations" in review.meta, false);
  assert.equal("run" in review, false);
  assert.throws(() => {
    // @ts-expect-error The schema must stay in sync with validation.
    review.meta.input = input;
  }, TypeError);
  assert.throws(() => {
    // @ts-expect-error The metadata reference is read-only.
    review.meta = { ...review.meta, name: "other" };
  }, TypeError);
});

test("the workflow copies and freezes only the supplied hints", () => {
  const annotations = { openWorldHint: false };
  const work = workflow({
    ...definition,
    title: "Check locally",
    annotations,
    run() {},
  });
  annotations.openWorldHint = true;
  assert.equal(work.meta.title, "Check locally");
  assert.deepEqual(work.meta.annotations, { openWorldHint: false });
  assert.throws(() => {
    // @ts-expect-error Hints cannot change after publication.
    work.meta.annotations.openWorldHint = true;
  }, TypeError);
});

test("invalid titles and hints identify the offending field", () => {
  const options = { ...definition, run() {} };
  assert.throws(() => workflow({ ...options, title: " \t" }), /title/);
  assert.throws(
    // @ts-expect-error Unknown hints are also rejected at runtime.
    () => workflow({ ...options, annotations: { readOnly: true } }),
    /readOnly/,
  );
  assert.throws(
    // @ts-expect-error Hints must be booleans.
    () => workflow({ ...options, annotations: { readOnlyHint: 1 } }),
    /readOnlyHint/,
  );
});

test("sync and async handlers supply the output schema's input type", async () => {
  const output = z.string().transform(async (value) => Number(value));
  const options: WorkflowMetadata<typeof definition.input, typeof output> = {
    ...definition,
    output,
  };
  const sync = workflow({ ...options, run: () => "41" });
  const asyncWork = workflow({ ...options, run: async () => "42" });
  const first: Promise<number> = sync({});
  const typed: Workflow<typeof definition.input, number> = asyncWork;
  const second: Promise<number> = typed({});
  assert.deepEqual(await Promise.all([first, second]), [41, 42]);
  assert.equal(sync.meta.output, output);
  assert.throws(() => {
    // @ts-expect-error The output schema is read-only.
    sync.meta.output = output;
  }, TypeError);

  // @ts-expect-error A boolean cannot be parsed as a string.
  workflow({ ...options, run: () => true });
  const invalid = { ...options, run: async () => true };
  // @ts-expect-error A variable with output must not match the untyped overload.
  workflow(invalid);
});

test("nested calls validate results once and return the parsed defaults", async (t) => {
  const validate = t.mock.fn(async () => true);
  const child = workflow({
    ...definition,
    input: z.object({ issue: z.string() }),
    output: z
      .object({ issue: z.string().min(1), done: z.boolean().default(false) })
      .refine(validate),
    run: ({ issue }) => ({ issue }),
  });
  const parent = workflow({
    ...definition,
    input: child.meta.input,
    run: (input) => child(input),
  });
  const result: Promise<{ issue: string; done: boolean }> = parent({
    issue: "BUG-42",
  });
  assert.deepEqual(await result, { issue: "BUG-42", done: false });
  assert.equal(validate.mock.callCount(), 1);
  await assert.rejects(parent({ issue: "" }), z.ZodError);
});

test("cancellation and deadlines interrupt a pending output validator", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: { createSession: () => assert.fail("Unexpected session") },
  });
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<boolean>();
    const work = workflow({
      ...definition,
      timeoutMs: 100,
      output: z.string().refine(() => {
        started.resolve();
        return gate.promise;
      }),
      run: () => "late",
    });
    const running = runtime.run(work, {}, controller.signal);
    await started.promise;
    if (cancel) controller.abort();
    else t.mock.timers.tick(100);
    await assert.rejects(
      running,
      cancel ? { name: "AbortError" } : TimeoutError,
    );
    gate.resolve(true);
  }
});

test("missing or mistyped fields reject before the handler runs", async (t) => {
  const run = t.mock.fn();
  const review = workflow({
    name: "review",
    description: "Review an issue",
    input: z.object({ issue: z.string() }),
    run,
  });

  // @ts-expect-error The caller must provide an issue.
  await assert.rejects(review({}), z.ZodError);
  // @ts-expect-error The issue must be a string.
  await assert.rejects(review({ issue: 123 }), z.ZodError);
  assert.equal(run.mock.callCount(), 0);
});

test("nested calls validate independently and await schema transforms", async (t) => {
  const run = t.mock.fn((issue: number) => issue + 1);
  const next = workflow({
    name: "next",
    description: "Find the next issue number",
    input: z.object({
      issue: z
        .string()
        .regex(/^\d+$/)
        .transform(async (s) => Number(s)),
    }),
    run: ({ issue }) => run(issue),
  });
  const parent = workflow({
    name: "parent",
    description: "Prepare an issue number",
    input: z.object({ key: z.string() }),
    async run({ key }) {
      return next({ issue: key });
    },
  });

  const result: Promise<number> = parent({ key: "42" });
  assert.equal(await result, 43);
  await assert.rejects(parent({ key: "invalid" }), z.ZodError);
  assert.equal(run.mock.callCount(), 1);
});
