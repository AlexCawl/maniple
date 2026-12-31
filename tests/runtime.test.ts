import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import type { HarnessSession } from "../src/harnesses/harness.ts";
import { session, workflow, z } from "../src/index.ts";
import { workflowDirectory } from "../src/mcp/discovery.ts";
import { createRunRegistry } from "../src/runtime/runs.ts";
import { createRuntime, currentRun } from "../src/runtime/runtime.ts";

test("the runtime opens sessions on demand in the selected project", async (t) => {
  const session: HarnessSession = {
    run: async (prompt) => prompt,
    interrupt: async () => {},
    close: async () => {},
  };
  const createSession = t.mock.fn(async () => session);
  const runtime = createRuntime({ cwd: "project", harness: { createSession } });

  assert.equal(runtime.cwd, resolve("project"));
  assert.equal(createSession.mock.callCount(), 0);
  assert.equal(await runtime.createSession(), session);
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

test("the registry defers validation and waits for a pending session close", async (t) => {
  const cleanup = Promise.withResolvers<void>();
  const close = t.mock.fn(() => cleanup.promise);
  const runtime = createRuntime({
    cwd: import.meta.dirname,
    harness: {
      async createSession() {
        return {
          run: async (prompt) => prompt,
          interrupt: async () => {},
          close,
        };
      },
    },
  });
  const runs = createRunRegistry(runtime);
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

  const id = runs.start(work, {});
  assert.equal(validate.mock.callCount(), 0);
  await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
  assert.equal(validate.mock.callCount(), 1);
  assert.deepEqual(runs.get(id), { status: "running" });
  cleanup.resolve();
  await t.waitFor(() => assert.equal(runs.get(id)?.status, "completed"));
  assert.equal(close.mock.callCount(), 1);
  result.count++;
  assert.deepEqual(runs.get(id), { status: "completed", result: { count: 1 } });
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
      return context;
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
  assert.equal(a.signal, controller.signal);
  assert.notEqual(a.signal, b.signal);
  assert.equal(currentRun(), undefined);
});

const runtimeWithoutSessions = createRuntime({
  cwd: import.meta.dirname,
  harness: { createSession: () => assert.fail("Unexpected session") },
});

test("cancellation before dispatch skips the workflow entirely", async (t) => {
  const runs = createRunRegistry(runtimeWithoutSessions);
  const work = t.mock.fn(async () => "unexpected");
  const id = runs.start(work, {});
  assert.deepEqual(runs.cancel(id), { status: "cancelling" });
  assert.deepEqual(runs.cancel(id), { status: "cancelling" });
  await t.waitFor(() =>
    assert.deepEqual(runs.get(id), { status: "cancelled" }),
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
  await runtimeWithoutSessions.run(
    async () => {
      const first = nested({});
      await t.waitFor(() => assert.equal(validate.mock.callCount(), 1));
      controller.abort();
      gate.resolve(true);
      await assert.rejects(first, { name: "AbortError" });
      await assert.rejects(nested({}), { name: "AbortError" });
      assert.equal(validate.mock.callCount(), 1);
      assert.equal(body.mock.callCount(), 0);
    },
    {},
    controller.signal,
  );
});

test("a late success cannot replace an accepted cancellation", async (t) => {
  const runs = createRunRegistry(runtimeWithoutSessions);
  const gate = Promise.withResolvers<string>();
  const work = t.mock.fn(() => gate.promise);
  const id = runs.start(work, {});
  await t.waitFor(() => assert.equal(work.mock.callCount(), 1));
  assert.deepEqual(runs.cancel(id), { status: "cancelling" });
  assert.deepEqual(runs.get(id), { status: "cancelling" });
  gate.resolve("too late");
  await t.waitFor(() =>
    assert.deepEqual(runs.get(id), { status: "cancelled" }),
  );
});

test("earlier cancellation wins when cleanup outlasts the workflow timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runs = createRunRegistry(runtimeWithoutSessions);
  const started = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  const work = workflow({
    name: "work",
    description: "Wait for cleanup",
    input: z.object({}),
    timeoutMs: 100,
    async run() {
      started.resolve();
      await cleanup.promise;
    },
  });
  const id = runs.start(work, {});
  await started.promise;
  assert.deepEqual(runs.cancel(id), { status: "cancelling" });
  t.mock.timers.tick(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(runs.get(id), { status: "cancelling" });
  cleanup.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(runs.get(id), { status: "cancelled" });
});
