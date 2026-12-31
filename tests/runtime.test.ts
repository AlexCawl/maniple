import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import type { HarnessSession } from "../src/harnesses/harness.ts";
import { agent, exec, session, workflow, z } from "../src/index.ts";
import { workflowDirectory } from "../src/mcp/discovery.ts";
import { currentRun, currentSignal } from "../src/runtime/scope.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

test("the runtime opens sessions on demand in the selected project", async (t) => {
  const session: HarnessSession = {
    startTurn: (prompt) => ({
      result: Promise.resolve(prompt),
      async interrupt() {},
    }),
    close: async () => {},
  };
  const createSession = t.mock.fn(async () => session);
  const runtime = createRuntime({ cwd: "project", harness: { createSession } });

  assert.equal(runtime.cwd, resolve("project"));
  assert.equal(createSession.mock.callCount(), 0);
  const worker = await runtime.createSession();
  assert.equal(await worker.run("ok"), "ok");
  await worker.close();
  assert.deepEqual(createSession.mock.calls[0].arguments, [
    { cwd: runtime.cwd },
  ]);
});

test("MCP looks for workflows relative to the project root", () => {
  assert.equal(
    workflowDirectory(resolve("project")),
    resolve("project", ".agents", "workflows"),
  );
});

test("the runtime validates once and waits for a pending session close", async (t) => {
  const cleanup = Promise.withResolvers<void>();
  const close = t.mock.fn(() => cleanup.promise);
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return {
          startTurn: () => assert.fail("Unexpected turn"),
          close,
        };
      },
    },
  });
  const validate = t.mock.fn(() => true);
  const result = { count: 1 };
  const work = workflow({
    name: "work",
    description: "Open a session",
    input: z.object({}).refine(validate),
    async run() {
      const worker = await session();
      void worker.close();
      return result;
    },
  });

  const completed = t.mock.fn();
  const running = runtime.run(work, {}).then(completed);
  await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
  assert.equal(validate.mock.callCount(), 1);
  assert.equal(completed.mock.callCount(), 0);
  cleanup.resolve();
  await running;
  assert.equal(close.mock.callCount(), 1);
  assert.deepEqual(completed.mock.calls[0].arguments, [result]);
});

test("nested workflows share their own run context across concurrent calls", async () => {
  const nested = workflow({
    name: "nested",
    description: "Read the active context",
    input: z.object({}),
    run: () => currentRun(),
  });
  const outer = workflow({
    name: "outer",
    description: "Check context propagation",
    input: z.object({}),
    async run() {
      const context = currentRun();
      assert.ok(context);
      assert.equal(await nested({}), context);
      return { ...context, signal: currentSignal()! };
    },
  });

  const harness = { createSession: () => assert.fail("Unexpected session") };
  const first = createRuntime({ cwd: "first", harness });
  const second = createRuntime({ cwd: "second", harness });
  const controller = new AbortController();
  const [a, b] = await Promise.all([
    first.run(outer, {}, controller.signal),
    second.run(outer, {}),
  ]);

  assert.equal(a.cwd, first.cwd);
  assert.equal(b.cwd, second.cwd);
  assert.equal(a.createSession, first.createSession);
  assert.equal(b.createSession, second.createSession);
  assert.notEqual(a.signal, b.signal);
  controller.abort();
  assert.equal(a.signal.aborted, true);
  assert.equal(b.signal.aborted, false);
  assert.equal(currentRun(), undefined);
});

const runtimeWithoutSessions = createRuntime({
  cwd: import.meta.dirname,
  harness: { createSession: () => assert.fail("Unexpected session") },
});

test("a finished run rejects late SDK work after success or failure", async (t) => {
  const body = t.mock.fn(() => "late");
  const nested = workflow({
    name: "late",
    description: "Attempt a late call",
    input: z.object({}),
    run: body,
  });
  for (const fail of [false, true]) {
    const gate = Promise.withResolvers<void>();
    let later: Promise<void>;
    const run = runtimeWithoutSessions.run(async () => {
      later = gate.promise.then(async () => {
        const reason = fail ? { name: "AbortError" } : /run has ended/;
        await assert.rejects(exec(process.execPath, ["--version"]), reason);
        await assert.rejects(agent("late"), reason);
        await assert.rejects(session(), reason);
        await assert.rejects(nested({}), reason);
      });
      if (fail) throw new Error("failed");
    }, {});
    if (fail) await assert.rejects(run, /failed/);
    else await run;
    gate.resolve();
    await later!;
  }
  assert.equal(body.mock.callCount(), 0);
});

test("cancellation before dispatch skips the workflow entirely", async (t) => {
  const work = t.mock.fn(async () => "unexpected");
  await assert.rejects(
    runtimeWithoutSessions.run(work, {}, AbortSignal.abort()),
    { name: "AbortError" },
  );
  assert.equal(work.mock.callCount(), 0);
});

test("cancelling during validation blocks the handler and later nested calls", async (t) => {
  const controller = new AbortController();
  const gate = Promise.withResolvers<boolean>();
  const validate = t.mock.fn(() => gate.promise);
  const body = t.mock.fn(() => "unexpected");
  const nested = workflow({
    name: "nested",
    description: "Wait during validation",
    input: z.object({}).refine(validate),
    run: body,
  });
  const work = t.mock.fn(async () => {
    const first = nested({});
    await t.waitFor(() => assert.equal(validate.mock.callCount(), 1));
    controller.abort();
    gate.resolve(true);
    await assert.rejects(first, { name: "AbortError" });
    await assert.rejects(nested({}), { name: "AbortError" });
  });
  await assert.rejects(
    runtimeWithoutSessions.run(work, {}, controller.signal),
    {
      name: "AbortError",
    },
  );
  await work.mock.calls[0].result;
  assert.equal(validate.mock.callCount(), 1);
  assert.equal(body.mock.callCount(), 0);
});

test("a late success cannot replace an accepted cancellation", async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers<string>();
  const running = runtimeWithoutSessions.run(
    () => gate.promise,
    {},
    controller.signal,
  );
  controller.abort();
  gate.resolve("too late");
  await assert.rejects(running, { name: "AbortError" });
});

test("earlier cancellation wins when cleanup outlasts the workflow timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  const close = t.mock.fn(() => cleanup.promise);
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return { startTurn: () => assert.fail("Unexpected turn"), close };
      },
    },
  });
  const work = workflow({
    name: "work",
    description: "Wait for cleanup",
    input: z.object({}),
    timeoutMs: 100,
    async run() {
      await session();
      started.resolve();
      await new Promise(() => {});
    },
  });
  const settled = t.mock.fn();
  const running = runtime.run(work, {}, controller.signal).finally(settled);
  await started.promise;
  controller.abort();
  t.mock.timers.tick(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(close.mock.callCount(), 1);
  assert.equal(settled.mock.callCount(), 0);
  cleanup.resolve();
  await assert.rejects(running, { name: "AbortError" });
});
