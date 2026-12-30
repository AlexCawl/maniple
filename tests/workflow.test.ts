import assert from "node:assert/strict";
import { test } from "node:test";
import { workflow, z } from "../src/index.ts";

test("a sync handler receives parsed values and returns a typed promise", async () => {
  const review = workflow({
    name: "review",
    description: "Prepare review options",
    input: z.object({
      issue: z.string().trim(),
      strict: z.boolean().default(false),
    }),
    run({ issue, strict }) {
      return { issue, strict };
    },
  });

  const result: Promise<{ issue: string; strict: boolean }> = review({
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
