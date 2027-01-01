import assert from "node:assert/strict";
import { test } from "node:test";
import { elicit, progress, TimeoutError, workflow, z } from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import type { FormAnswer, ProgressUpdate } from "../src/sdk/interactions.ts";

const runtime = createRuntime({
  cwd: import.meta.dirname,
  harness: { createSession: () => assert.fail("Unexpected session") },
});
const definition = {
  name: "check",
  description: "Check an issue",
  input: z.object({}),
};
const confirmation = { message: "Proceed?", requestedSchema: z.object({}) };

test("nested interactions stay with their caller and infer parsed content", async (t) => {
  const transform = t.mock.fn(async (value: string) => Number(value));
  const requestedSchema = z.object({
    choice: z.enum(["dev", "test"]),
    count: z.string().transform(transform),
  });
  const nested = workflow({
    ...definition,
    input: z.object({ name: z.string() }),
    async run({ name }) {
      await progress({ progress: 2, total: 5, message: name });
      const answer = await elicit({ message: name, requestedSchema });
      if (answer.action !== "accept") {
        // @ts-expect-error Only accepted input has content.
        assert.equal(answer.content, undefined);
        return;
      }
      const choice: "dev" | "test" = answer.content.choice;
      const count: number = answer.content.count;
      return { choice, count };
    },
  });
  await Promise.all(
    ["dev", "test"].map(async (name) => {
      const updates: ProgressUpdate[] = [];
      const result = await runtime.run(() => nested({ name }), {}, undefined, {
        async progress(update) {
          updates.push(update);
        },
        async elicit(request) {
          assert.equal(request.message, name);
          assert.equal(request.requestedSchema, requestedSchema);
          return { action: "accept", content: { choice: name, count: "42" } };
        },
      });
      assert.deepEqual(updates, [{ progress: 2, total: 5, message: name }]);
      assert.deepEqual(result, { choice: name, count: 42 });
    }),
  );
  assert.equal(transform.mock.callCount(), 2);
});

test("progress without a receiver resolves and nonfinite numbers never reach the caller", async (t) => {
  await progress({ progress: 1 });
  await runtime.run(() => progress({ progress: 1 }), {});
  const notify = t.mock.fn(async () => {});
  await runtime.run(
    async () => {
      for (const invalid of [NaN, Infinity, -Infinity]) {
        await assert.rejects(progress({ progress: invalid }), z.ZodError);
        await assert.rejects(
          progress({ progress: 1, total: invalid }),
          z.ZodError,
        );
      }
      await progress({ progress: 1 });
    },
    {},
    undefined,
    { progress: notify },
  );
  assert.equal(notify.mock.callCount(), 1);
});

test("a confirmation needs no content and a refusal supplies none", async () => {
  for (const action of ["accept", "decline", "cancel"] as const) {
    const answer = await runtime.run(
      () => elicit(confirmation),
      {},
      undefined,
      {
        elicit: async () => ({ action }),
      },
    );
    assert.deepEqual(
      answer,
      action === "accept" ? { action, content: {} } : { action },
    );
  }
});

test("unavailable forms, invalid schemas and invalid answers reject", async () => {
  await assert.rejects(
    runtime.run(() => elicit(confirmation), {}),
    /unavailable/,
  );
  const request = {
    ...confirmation,
    requestedSchema: z.object({ choice: z.enum(["dev", "test"]) }),
  };
  await runtime.run(
    async () => {
      await assert.rejects(
        // @ts-expect-error Only object schemas can be forms.
        elicit({ ...request, requestedSchema: z.string() }),
        /Zod object/,
      );
      await assert.rejects(elicit(request), z.ZodError);
      await assert.rejects(elicit(confirmation), /Unexpected content/);
    },
    {},
    undefined,
    {
      elicit: async () => ({
        action: "accept",
        content: { choice: "unknown" },
      }),
    },
  );
  await assert.rejects(
    runtime.run(() => elicit(request), {}, undefined, {
      elicit: async () => ({ action: "accept" }),
    }),
    z.ZodError,
  );
});

test("time waiting for input counts towards the original workflow deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers<FormAnswer>();
  const asked = Promise.withResolvers<void>();
  const second = Promise.withResolvers<AbortSignal>();
  const work = workflow({
    ...definition,
    timeoutMs: 100,
    async run() {
      await elicit(confirmation);
      await elicit({ ...confirmation, message: "Again?" });
    },
  });
  const result = runtime.run(work, {}, undefined, {
    elicit({ message }, signal) {
      if (message === confirmation.message) {
        asked.resolve();
        return first.promise;
      }
      second.resolve(signal);
      return new Promise(() => {});
    },
  });
  await asked.promise;
  t.mock.timers.tick(80);
  first.resolve({ action: "accept" });
  const pending = await second.promise;
  t.mock.timers.tick(20);
  await assert.rejects(result, TimeoutError);
  assert.ok(pending.reason instanceof TimeoutError);
});

test("a delayed answer without a deadline is valid", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const response = Promise.withResolvers<FormAnswer>();
  const result = runtime.run(() => elicit(confirmation), {}, undefined, {
    elicit: () => response.promise,
  });
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  response.resolve({ action: "accept" });
  assert.deepEqual(await result, { action: "accept", content: {} });
});

test("cancellation prevents progress and parsing of a late answer", async (t) => {
  const controller = new AbortController();
  const answer = Promise.withResolvers<FormAnswer>();
  const parse = t.mock.fn(() => true);
  const requestedSchema = z.object({}).refine(parse);
  const notify = t.mock.fn(async () => {});
  const work = t.mock.fn(async () => {
    await assert.rejects(elicit({ ...confirmation, requestedSchema }), {
      name: "AbortError",
    });
    await assert.rejects(progress({ progress: 1 }), { name: "AbortError" });
    await assert.rejects(elicit(confirmation), { name: "AbortError" });
  });
  const run = runtime.run(work, {}, controller.signal, {
    progress: notify,
    elicit: () => answer.promise,
  });
  controller.abort();
  await assert.rejects(run, { name: "AbortError" });
  await work.mock.calls[0].result;
  answer.resolve({ action: "accept" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(notify.mock.callCount(), 0);
  assert.equal(parse.mock.callCount(), 0);
});

test("a finished handler cancels its open and queued forms without cancelling its parent's form", async () => {
  const opened = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<void>();
  const parent = Promise.withResolvers<AbortSignal>();
  const questions: string[] = [];
  const ask = (message: string) =>
    assert.rejects(elicit({ ...confirmation, message }), {
      name: "AbortError",
    });
  const child = workflow({
    ...definition,
    async run() {
      const stopped = Promise.all([ask("child"), ask("queued")]);
      await finish.promise;
      return { stopped };
    },
  });
  const { stopped } = await runtime.run(
    async () => {
      const work = child({});
      const signal = await opened.promise;
      const question = ask("parent");
      finish.resolve();
      const childResult = await work;
      await childResult.stopped;
      assert.equal(signal.aborted, true);
      assert.equal((await parent.promise).aborted, false);
      return { stopped: question };
    },
    {},
    undefined,
    {
      elicit({ message }, signal) {
        questions.push(message);
        if (message === "child") opened.resolve(signal);
        if (message === "parent") parent.resolve(signal);
        return new Promise(() => {});
      },
    },
  );
  await stopped;
  assert.deepEqual(questions, ["child", "parent"]);
  assert.equal((await parent.promise).aborted, true);
});
