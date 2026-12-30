import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agent,
  exec,
  session,
  TimeoutError,
  workflow,
  z,
} from "../src/index.ts";
import type { HarnessSession } from "../src/harnesses/harness.ts";
import { createRuntime, currentSignal } from "../src/runtime/runtime.ts";

const definition = {
  name: "check",
  description: "Check an issue",
  input: z.object({}),
};

test("workflow timeout values are validated at definition time", () => {
  for (const timeoutMs of [0, -1, 0.1, NaN, Infinity, 2_147_483_648]) {
    assert.throws(
      () => workflow({ ...definition, timeoutMs, run() {} }),
      RangeError,
    );
  }
  const check = workflow({ ...definition, timeoutMs: 2_147_483_647, run() {} });
  assert.equal(check.meta.timeoutMs, 2_147_483_647);
});

test("workflow expiry bounds validation and blocks a late handler", async (t) => {
  const gate = Promise.withResolvers<boolean>();
  const run = t.mock.fn();
  const check = workflow({
    ...definition,
    timeoutMs: 20,
    input: definition.input.refine(() => gate.promise),
    run,
  });
  await assert.rejects(check({}), {
    name: "TimeoutError",
    timeoutMs: 20,
    message: 'Workflow "check" timed out after 20 ms',
  });
  gate.resolve(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(run.mock.callCount(), 0);
});

test("a parent deadline bounds nested work and prevents later SDK calls", async () => {
  const release = Promise.withResolvers<void>();
  const late = Promise.withResolvers<void>();
  const next = workflow({
    ...definition,
    run: () => assert.fail("Unexpected step"),
  });
  const child = workflow({
    ...definition,
    name: "child",
    timeoutMs: 10_000,
    async run() {
      await release.promise;
      late.resolve(next({}));
    },
  });
  const parent = workflow({
    ...definition,
    timeoutMs: 20,
    run: () => child({}),
  });
  await assert.rejects(parent({}), TimeoutError);
  release.resolve();
  await assert.rejects(late.promise, {
    message: 'Workflow "check" timed out after 20 ms',
  });
});

test("a shorter nested timeout is recoverable and a finished timer is cleared", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = workflow({
    ...definition,
    timeoutMs: 10,
    run: () => new Promise<never>(() => {}),
  });
  const parent = workflow({
    ...definition,
    timeoutMs: 100,
    async run() {
      const call = child({});
      t.mock.timers.tick(10);
      await assert.rejects(call, TimeoutError);
      return currentSignal();
    },
  });
  const signal = await parent({});
  assert.ok(signal);
  t.mock.timers.tick(100);
  assert.equal(signal.aborted, false);
  assert.equal(currentSignal(), undefined);
});

test("a command timeout stops only its process and allows a retry", async () => {
  await assert.rejects(exec("missing", [], { timeoutMs: 0 }), RangeError);
  const slow = exec(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
    timeoutMs: 40,
  });
  const fast = exec(process.execPath, ["-p", "42"]);
  await assert.rejects(slow, {
    name: "TimeoutError",
    timeoutMs: 40,
    message: `Command "${process.execPath}" timed out after 40 ms`,
  });
  assert.equal((await fast).stdout.trim(), "42");
  assert.equal(
    (await exec(process.execPath, ["-p", "43"])).stdout.trim(),
    "43",
  );
});

test("a standalone workflow interrupts a command with a longer timeout", async () => {
  const result = Promise.withResolvers<unknown>();
  const check = workflow({
    ...definition,
    timeoutMs: 40,
    async run() {
      try {
        await exec(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
          timeoutMs: 10_000,
        });
        result.resolve("unexpected success");
      } catch (error) {
        result.resolve(error);
      }
    },
  });
  await assert.rejects(check({}), TimeoutError);
  const reason = await result.promise;
  assert.ok(reason instanceof TimeoutError);
  assert.equal(reason.timeoutMs, 40);
});

test("the workflow deadline includes automatic session cleanup", async (t) => {
  const gate = Promise.withResolvers<void>();
  const close = t.mock.fn(() => gate.promise);
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return { run: async () => "unused", interrupt: async () => {}, close };
      },
    },
  });
  const check = workflow({
    ...definition,
    timeoutMs: 20,
    async run() {
      await session();
      return "done";
    },
  });
  await assert.rejects(runtime.run(check, {}), TimeoutError);
  assert.equal(close.mock.callCount(), 1);
  gate.resolve();
});

test("timeout releases open sessions even when the workflow never settles", async (t) => {
  const close = t.mock.fn(async () => {});
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return { run: async () => "unused", interrupt: async () => {}, close };
      },
    },
  });
  const check = workflow({
    ...definition,
    timeoutMs: 20,
    async run() {
      await session();
      await new Promise(() => {});
    },
  });
  await assert.rejects(runtime.run(check, {}), TimeoutError);
  await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
});

test("late session handles close once without a prompt", async (t) => {
  for (const open of [
    () => session({ timeoutMs: 20 }),
    () => agent("unexpected", { timeoutMs: 20 }),
  ]) {
    const opening = Promise.withResolvers<HarnessSession>();
    const runtime = createRuntime({
      cwd: import.meta.dirname,
      harness: { createSession: () => opening.promise },
    });
    const run = t.mock.fn(async () => "unexpected");
    const close = t.mock.fn(async () => {});
    await assert.rejects(
      runtime.run(async () => {
        await open();
      }, {}),
      TimeoutError,
    );
    opening.resolve({ run, close, interrupt: async () => {} });
    await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
    assert.equal(run.mock.callCount(), 0);
  }
});

test("an expired turn stays busy until its late reply and the session can be reused", async (t) => {
  const gate = Promise.withResolvers<string>();
  const interrupt = t.mock.fn(async () => {
    throw new Error("Interrupt refused");
  });
  const close = t.mock.fn(async () => {});
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return {
          run: async (prompt) => (prompt === "hold" ? gate.promise : prompt),
          interrupt,
          close,
        };
      },
    },
  });
  await runtime.run(async () => {
    await using worker = await session({ timeoutMs: 1000 });
    await assert.rejects(worker.run("hold", { timeoutMs: 20 }), TimeoutError);
    assert.equal(interrupt.mock.callCount(), 1);
    await assert.rejects(worker.run("early"), /active turn/);
    gate.resolve("too late");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const value: number = await worker.run(
      { prompt: '"42"', output: z.string().transform(Number) },
      { timeoutMs: 1000 },
    );
    assert.equal(value, 42);
  }, {});
  assert.equal(close.mock.callCount(), 1);
});

test("a timed workflow interrupts a borrowed session and a one-shot turn", async (t) => {
  const reply = Promise.withResolvers<string>();
  const interrupt = t.mock.fn(async () => {});
  const close = t.mock.fn(async () => {});
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return { run: () => reply.promise, interrupt, close };
      },
    },
  });
  await runtime.run(async () => {
    const worker = await session();
    const child = workflow({
      ...definition,
      timeoutMs: 20,
      run: () => Promise.all([worker.run("hold"), agent("hold")]),
    });
    await assert.rejects(child({}), TimeoutError);
    assert.equal(interrupt.mock.callCount(), 2);
  }, {});
  assert.equal(close.mock.callCount(), 0);
  reply.resolve("late");
  await t.waitFor(() => assert.equal(close.mock.callCount(), 2));
});

test("a one-shot timeout includes asynchronous output validation", async (t) => {
  const interrupt = t.mock.fn(async () => {});
  const close = t.mock.fn(async () => {});
  const gate = Promise.withResolvers<boolean>();
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return { run: async () => "42", interrupt, close };
      },
    },
  });
  await runtime.run(async () => {
    await assert.rejects(
      agent(
        {
          prompt: "validate",
          output: z.number().refine(() => gate.promise),
        },
        { timeoutMs: 20 },
      ),
      TimeoutError,
    );
    assert.equal(interrupt.mock.callCount(), 0);
    await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
    gate.resolve(true);
    assert.equal(await agent("retry"), "42");
  }, {});
});
