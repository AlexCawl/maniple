import assert from "node:assert/strict";
import { test } from "node:test";
import { agent, session, workflow, z } from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

function fakeRuntime(
  reply: (
    turns: readonly string[],
    output?: object,
  ) => string | Promise<string> = (turns) => turns.join(" / "),
) {
  const conversations: { prompts: string[]; closes: number }[] = [];
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        const prompts: string[] = [];
        const conversation = { prompts, closes: 0 };
        conversations.push(conversation);
        return {
          startTurn(prompt, output) {
            prompts.push(prompt);
            return {
              result: Promise.resolve(reply(prompts, output)),
              async interrupt() {},
            };
          },
          async close() {
            conversation.closes++;
          },
        };
      },
    },
  });
  return { runtime, conversations };
}

test("a developer keeps history while parallel reviews start fresh", async () => {
  const { runtime, conversations } = fakeRuntime();
  const fix = workflow({
    name: "fix",
    description: "Fix an issue and request independent reviews",
    input: z.object({ issue: z.string() }),
    async run({ issue }) {
      await using developer = await session();
      await developer.run(issue);
      const reviews = await Promise.all([agent("tests"), agent("style")]);
      assert.deepEqual(reviews, ["tests", "style"]);
      return await developer.run("revise");
    },
  });

  const result: string = await runtime.run(fix, { issue: "BUG-42" });
  assert.equal(result, "BUG-42 / revise");
  assert.deepEqual(conversations, [
    { prompts: ["BUG-42", "revise"], closes: 1 },
    { prompts: ["tests"], closes: 1 },
    { prompts: ["style"], closes: 1 },
  ]);
});

test("each turn uses its own output schema and infers the parsed type", async () => {
  const output = z
    .object({ approved: z.boolean() })
    .transform(async (value) => value.approved);
  const { runtime } = fakeRuntime((_, schema) => {
    if (!schema) return "plain text";
    assert.deepEqual(schema, z.toJSONSchema(output, { io: "input" }));
    return '{"approved":false}';
  });

  await runtime.run(async () => {
    await using developer = await session();
    const approved: boolean = await developer.run({ prompt: "check", output });
    const text: string = await developer.run("explain");
    const review: boolean = await agent({ prompt: "review", output });
    assert.equal(approved, false);
    assert.equal(text, "plain text");
    assert.equal(review, false);
  }, {});
});

test("one-shot calls close on adapter, JSON and schema errors", async () => {
  const failure = new Error("Turn failed");
  const { runtime, conversations } = fakeRuntime(([prompt]) => {
    if (prompt === "fail") throw failure;
    return prompt;
  });
  const output = z.object({ approved: z.boolean() });

  await runtime.run(async () => {
    await assert.rejects(agent("fail"), failure);
    await assert.rejects(agent({ prompt: "bad JSON", output }), SyntaxError);
    await assert.rejects(agent({ prompt: "{}", output }), z.ZodError);
    assert.deepEqual(
      conversations.map((c) => c.closes),
      [1, 1, 1],
    );
  }, {});
});

test("a session rejects overlapping turns and remains usable after a failed turn", async () => {
  const pending = Promise.withResolvers<string>();
  const { runtime, conversations } = fakeRuntime((turns) =>
    turns.length === 1 ? pending.promise : "recovered",
  );
  await runtime.run(async () => {
    await using worker = await session();
    const first = worker.run("start");
    await assert.rejects(worker.run("overlap"), /active turn/);
    pending.reject(new Error("Turn failed"));
    await assert.rejects(first, /Turn failed/);
    assert.equal(await worker.run("retry"), "recovered");
  }, {});
  assert.deepEqual(conversations[0].prompts, ["start", "retry"]);
});

test("the session stays busy until output validation and close both finish", async () => {
  const { runtime, conversations } = fakeRuntime(() => "42");
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<boolean>();
  const output = z.number().refine(() => {
    started.resolve();
    return gate.promise;
  });
  await runtime.run(async () => {
    const worker = await session();
    const turn = worker.run({ prompt: "check", output });
    await started.promise;
    await assert.rejects(worker.run("overlap"), /active turn/);
    const closed = worker.close();
    assert.equal(conversations[0].closes, 0);
    gate.resolve(true);
    assert.equal(await turn, 42);
    await closed;
  }, {});
  assert.deepEqual(conversations, [{ prompts: ["check"], closes: 1 }]);
});

test("manual close and automatic disposal close the session only once", async () => {
  const { runtime, conversations } = fakeRuntime();
  await runtime.run(async () => {
    await using worker = await session();
    await Promise.all([worker.close(), worker.close()]);
    await assert.rejects(worker.run("late"), /closed/);
  }, {});
  assert.deepEqual(conversations, [{ prompts: [], closes: 1 }]);
});

test("close waits for the current turn and rejects new ones immediately", async () => {
  const pending = Promise.withResolvers<string>();
  const { runtime, conversations } = fakeRuntime(() => pending.promise);
  await runtime.run(async () => {
    const worker = await session();
    const turn = worker.run("start");
    const closing = worker.close();
    assert.equal(conversations[0].closes, 0);
    pending.resolve("finished");
    await assert.rejects(worker.run("late"), /closed/);
    assert.equal(await turn, "finished");
    await closing;
    assert.equal(conversations[0].closes, 1);
  }, {});
});

test("await using disposes a session when the workflow throws", async () => {
  const { runtime, conversations } = fakeRuntime();
  await runtime.run(async () => {
    async function fail() {
      await using worker = await session();
      await worker.run("start");
      throw new Error("Workflow failed");
    }

    await assert.rejects(fail(), /Workflow failed/);
    assert.equal(conversations[0].closes, 1);
  }, {});
});

test("the runtime closes forgotten sessions on failure", async () => {
  const { runtime, conversations } = fakeRuntime();
  await assert.rejects(
    runtime.run(async () => {
      await session();
      throw new Error("Workflow failed");
    }, {}),
    /Workflow failed/,
  );
  assert.deepEqual(conversations, [{ prompts: [], closes: 1 }]);
});

test("a session opening as the run ends cannot escape cleanup", async () => {
  const { runtime, conversations } = fakeRuntime();
  const { opening } = await runtime.run(
    async () => ({ opening: session() }),
    {},
  );
  const worker = await opening;
  await assert.rejects(worker.run("late"), /closed/);
  assert.deepEqual(conversations, [{ prompts: [], closes: 1 }]);
});

test("cancellation during session creation closes the handle without a turn", async () => {
  const { runtime, conversations } = fakeRuntime();
  const controller = new AbortController();
  const running = runtime.run(() => agent("cancelled"), {}, controller.signal);
  controller.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.deepEqual(conversations, [{ prompts: [], closes: 1 }]);
});

test("cancellation frees sessions even when output validation stalls", async () => {
  const { runtime, conversations } = fakeRuntime(() => "42");
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const output = z.number().refine(() => {
    started.resolve();
    return new Promise<boolean>(() => {});
  });
  const running = runtime.run(
    () => agent({ prompt: "validate", output }),
    {},
    controller.signal,
  );
  await started.promise;
  controller.abort();
  const cancelled = assert.rejects(running, { name: "AbortError" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(conversations, [{ prompts: ["validate"], closes: 1 }]);
  await cancelled;
});

test("agent calls require a runtime", async () => {
  await assert.rejects(agent("review"), /active workflow run/);
  await assert.rejects(session(), /active workflow run/);
});

test("cancellation drains parallel one-shot calls after the first rejection", async (t) => {
  const cleanup = Promise.withResolvers<void>();
  const close = t.mock.fn(async (prompt: string) => {
    if (prompt === "slow") await cleanup.promise;
  });
  const started = t.mock.fn();
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        const reply = Promise.withResolvers<string>();
        let prompt: string;
        return {
          startTurn(value) {
            prompt = value;
            started();
            return {
              result: reply.promise,
              async interrupt() {
                reply.reject(new DOMException("Interrupted", "AbortError"));
              },
            };
          },
          close: () => close(prompt),
        };
      },
    },
  });
  const controller = new AbortController();
  const rejected = t.mock.fn();
  const settled = t.mock.fn();
  const running = runtime
    .run(
      async () => {
        await Promise.all([agent("fast"), agent("slow")]).catch(rejected);
      },
      {},
      controller.signal,
    )
    .finally(settled);
  await t.waitFor(() => assert.equal(started.mock.callCount(), 2));
  controller.abort();
  await t.waitFor(() => assert.equal(rejected.mock.callCount(), 1));
  assert.equal(close.mock.callCount(), 2);
  assert.equal(settled.mock.callCount(), 0);
  cleanup.resolve();
  await assert.rejects(running, { name: "AbortError" });
});

test("a caught cancellation cannot start another agent, session or turn", async (t) => {
  const controller = new AbortController();
  const { runtime, conversations } = fakeRuntime(() => {
    controller.abort();
    return "late";
  });
  const work = t.mock.fn(async () => {
    const worker = await session();
    await assert.rejects(worker.run("first"), { name: "AbortError" });
    await assert.rejects(worker.run("next"), { name: "AbortError" });
    await assert.rejects(session(), { name: "AbortError" });
    await assert.rejects(agent("review"), { name: "AbortError" });
  });
  await assert.rejects(runtime.run(work, {}, controller.signal), {
    name: "AbortError",
  });
  await work.mock.calls[0].result;
  assert.deepEqual(conversations, [{ prompts: ["first"], closes: 1 }]);
});
