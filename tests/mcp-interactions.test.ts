import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  Client,
  InMemoryTransport,
  isInputRequiredResult,
  ProtocolErrorCode,
  type CallToolResult,
  type ClientCapabilities,
  type ProgressNotificationParams,
} from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import { InMemoryTaskStore } from "@modelcontextprotocol/server/ext/tasks";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  agent,
  elicit,
  exec,
  progress,
  session,
  workflow,
  z,
} from "../src/index.ts";
import type { Harness } from "../src/harnesses/harness.ts";
import { createServerFactory } from "../src/mcp/server.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

const confirmation = { message: "Proceed?", requestedSchema: z.object({}) };
const visit = {
  message: "Visit the service?",
  url: "https://example.invalid/start",
};
const both = { form: {}, url: {} };
const prompts = { form: () => elicit(confirmation), url: () => elicit(visit) };
const invalid = { code: ProtocolErrorCode.InvalidParams };
const child = workflow({
  name: "child",
  description: "Nested question",
  timeoutMs: 10,
  input: z.object({}),
  run: prompts.form,
});

function approvalHarness(requested: () => void): Harness {
  return {
    async createSession() {
      return {
        startTurn(_, __, approval) {
          assert.ok(approval);
          const result = approval
            .confirm("Run command?", approval.signal)
            .then((ok) => (ok ? "approved" : "denied"));
          requested();
          return { result, async interrupt() {} };
        },
        async close() {},
      };
    },
  };
}

async function connect(
  run: () => unknown,
  {
    legacy = false,
    elicitation = { form: {} },
    tasks,
    timeoutMs,
    cwd = import.meta.dirname,
    harness = {
      async createSession() {
        return assert.fail("Unexpected session");
      },
    },
  }: {
    legacy?: boolean;
    tasks?: TasksClientExtension;
    elicitation?: ClientCapabilities["elicitation"] | false;
    timeoutMs?: number;
    cwd?: string;
    harness?: Harness;
  } = {},
) {
  let parses = 0;
  const work = workflow({
    name: "work",
    description: "Test interactions",
    input: z.unknown().transform(() => ++parses),
    run,
    timeoutMs,
  });
  const catalog = {
    workflows: new Map([["work", work]]),
    tools: [],
    resources: [],
    contents: new Map(),
    subscribe: () => () => {},
    async [Symbol.asyncDispose]() {},
  };
  const runtime = createRuntime({ cwd, harness });
  const [remote, transport] = InMemoryTransport.createLinkedPair();
  serveStdio(createServerFactory(catalog, runtime), { transport });
  const client = new Client(
    { name: "test", version: "1" },
    {
      versionNegotiation: { mode: legacy ? "legacy" : { pin: "2026-07-28" } },
      capabilities: elicitation ? { elicitation } : {},
      extensions: tasks && [tasks],
    },
  );
  const updates: ProgressNotificationParams[] = [];
  client.setNotificationHandler("notifications/progress", ({ params }) => {
    updates.push(params);
  });
  await client.connect(remote);

  return {
    client,
    updates,
    get parses() {
      return parses;
    },
    round(params: Record<string, unknown> = {}, signal?: AbortSignal) {
      return client.request(
        { method: "tools/call", params: { name: "work", ...params } },
        { allowInputRequired: true, signal, timeout: 3000 },
      );
    },
    [Symbol.asyncDispose]: () => client.close(),
  };
}

async function connectTasks(
  t: TestContext,
  run: () => unknown,
  options?: Parameters<typeof connect>[1],
) {
  const tasks = new TasksClientExtension();
  const mcp = await connect(run, { ...options, tasks });
  return Object.assign(mcp, {
    tasks,
    async start(_meta?: { progressToken: number }) {
      const call = await tasks.callTool(
        { name: "work", _meta },
        { timeout: 3000 },
      );
      assert.equal(call.kind, "task");
      return call.task.taskId;
    },
    question(id: string, message = confirmation.message) {
      return t.waitFor(async () => {
        const task = await tasks.get(id);
        assert.equal(task.status, "input_required");
        const entries = Object.entries(task.inputRequests);
        assert.equal(entries.length, 1);
        const [key, request] = entries[0];
        assert.equal(request.method, "elicitation/create");
        assert.equal(request.params?.message, message);
        return key;
      });
    },
    result(id: string) {
      return t.waitFor(async () => {
        const task = await tasks.get(id);
        assert.equal(task.status, "completed");
        return task.result;
      });
    },
  });
}

function answer(result: CallToolResult, value: unknown = { action: "accept" }) {
  assert.ok(isInputRequiredResult(result));
  assert.ok(result.requestState && result.inputRequests);
  const keys = Object.keys(result.inputRequests);
  assert.equal(keys.length, 1);
  return {
    requestState: result.requestState,
    inputResponses: { [keys[0]]: value },
  };
}

test("a direct input retry stays direct when it declares Tasks", async (t) => {
  await using mcp = await connectTasks(t, prompts.form);
  const retry = answer(
    await mcp.round({
      _meta: { [CLIENT_CAPABILITIES_META_KEY]: { elicitation: { form: {} } } },
    }),
  );
  assert.deepEqual((await mcp.round(retry)).structuredContent, {
    action: "accept",
    content: {},
  });
  await assert.rejects(mcp.round(retry), invalid);
  assert.equal(mcp.parses, 1);
});

test("failed task creation never starts a direct run", async (t) => {
  t.mock.method(InMemoryTaskStore.prototype, "create", async () => {
    throw new Error("Cannot create task");
  });
  await using mcp = await connectTasks(t, () => assert.fail("Unexpected run"));
  await assert.rejects(mcp.start(), { code: ProtocolErrorCode.InternalError });
  assert.equal(mcp.parses, 0);
});

test("task progress stays isolated with or without a token and survives a cancelled poll", async (t) => {
  let runs = 0;
  await using mcp = await connectTasks(t, async () => {
    await progress({ progress: 1 });
    if (++runs === 1)
      await progress({ progress: 2, total: 5, message: "Testing" });
    return elicit(confirmation);
  });
  const first = await mcp.start();
  const key = await mcp.question(first);
  const other = await mcp.start({ progressToken: 0 });
  const otherKey = await mcp.question(other);
  const stop = new AbortController();
  const poll = mcp.tasks.get(first, { signal: stop.signal });
  stop.abort();
  await assert.rejects(poll);
  assert.equal((await mcp.tasks.get(first)).statusMessage, "2/5 Testing");
  assert.equal((await mcp.tasks.get(other)).statusMessage, "1");
  assert.deepEqual(mcp.updates, []);
  await mcp.tasks.update(first, { [otherKey]: { action: "accept" } });
  assert.equal(await mcp.question(first), key);
  await mcp.tasks.cancel(other);
  await mcp.tasks.update(first, { [key]: { action: "cancel" } });
  assert.deepEqual((await mcp.result(first)).structuredContent, {
    action: "cancel",
  });
  assert.equal((await mcp.tasks.get(other)).status, "cancelled");
});

test("a task asks for a URL, form and one-time command approval without replay", async (t) => {
  const requested = t.mock.fn();
  await using mcp = await connectTasks(
    t,
    async () => {
      const url = await elicit(visit);
      const form = await elicit({
        message: "Choose",
        requestedSchema: z.object({ choice: z.string().trim() }),
      });
      return [url, form, await agent("work")];
    },
    { elicitation: both, harness: approvalHarness(requested) },
  );
  const id = await mcp.start();
  const url = await mcp.question(id, visit.message);
  const snapshot = await mcp.tasks.get(id);
  assert.equal(snapshot.status, "input_required");
  assert.equal(snapshot.inputRequests[url].params?.url, visit.url);
  await mcp.tasks.update(id, { [url]: { action: "accept" } });
  const form = await mcp.question(id, "Choose");
  await mcp.tasks.update(id, {
    [form]: { action: "accept", content: { choice: " dev " } },
  });
  const approval = await mcp.question(id, "Run command?");
  await mcp.tasks.update(id, { [url]: { action: "accept" } });
  assert.equal(await mcp.question(id, "Run command?"), approval);
  await mcp.tasks.update(id, { [approval]: { action: "accept" } });
  assert.deepEqual((await mcp.result(id)).structuredContent, {
    result: [
      { action: "accept" },
      { action: "accept", content: { choice: "dev" } },
      "approved",
    ],
  });
  assert.equal(requested.mock.callCount(), 1);
  assert.equal(mcp.parses, 1);
});

test("task support grants neither form nor URL support", async (t) => {
  for (const [mode, ask] of Object.entries(prompts)) {
    const elicitation = { [mode === "form" ? "url" : "form"]: {} };
    await using mcp = await connectTasks(t, ask, { elicitation });
    const result = await mcp.result(await mcp.start());
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.structuredContent), /does not support/);
  }
});

test("unexpected confirmation content fails the task's tool result", async (t) => {
  await using mcp = await connectTasks(t, prompts.form);
  const id = await mcp.start();
  const key = await mcp.question(id);
  await mcp.tasks.update(id, {
    [key]: { action: "accept", content: { extra: true } },
  });
  const result = await mcp.result(id);
  assert.equal(result.isError, true);
  assert.deepEqual(result.structuredContent, {
    error: "Unexpected content in confirmation",
  });
});

test("an expired child question leaves its task ready for the parent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await using mcp = await connectTasks(t, async () => {
    await assert.rejects(child({}), { name: "TimeoutError" });
    return elicit({ ...confirmation, message: "Parent?" });
  });
  const id = await mcp.start();
  const childKey = await mcp.question(id);
  t.mock.timers.tick(10);
  const parentKey = await mcp.question(id, "Parent?");
  await mcp.tasks.update(id, { [childKey]: { action: "accept" } });
  assert.equal(await mcp.question(id, "Parent?"), parentKey);
  await mcp.tasks.update(id, { [parentKey]: { action: "decline" } });
  assert.deepEqual((await mcp.result(id)).structuredContent, {
    action: "decline",
  });
});

test("a disconnect rejects pending task input and drops the task", async (t) => {
  const stopped = Promise.withResolvers<unknown>();
  await using mcp = await connectTasks(t, () =>
    elicit(confirmation).catch(stopped.resolve),
  );
  const id = await mcp.start();
  await mcp.question(id);
  await mcp.client.close();
  const reason = await stopped.promise;
  assert.ok(reason instanceof Error);
  assert.equal(reason.name, "AbortError");
  await using other = await connectTasks(t, prompts.form);
  await assert.rejects(other.tasks.get(id), invalid);
});

test("a task timeout ends input even while automatic cleanup is pending", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const cleanup = Promise.withResolvers<void>();
  const close = t.mock.fn(() => cleanup.promise);
  await using mcp = await connectTasks(
    t,
    async () => {
      await session();
      return elicit(confirmation);
    },
    {
      timeoutMs: 100,
      harness: {
        async createSession() {
          return { startTurn: () => assert.fail("Unexpected turn"), close };
        },
      },
    },
  );
  const id = await mcp.start();
  const key = await mcp.question(id);
  t.mock.timers.tick(60);
  assert.equal(await mcp.question(id), key);
  t.mock.timers.tick(40);
  const result = await mcp.result(id);
  assert.equal(result.isError, true);
  assert.deepEqual(result.structuredContent, {
    error: 'Workflow "work" timed out after 100 ms',
  });
  assert.equal(close.mock.callCount(), 1);
  cleanup.resolve();
  await mcp.tasks.update(id, { [key]: { action: "accept" } });
  assert.deepEqual(await mcp.result(id), result);
});

test("repeated task cancellation wins over a deadline and a late turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<string>();
  const interrupt = t.mock.fn(async () => {});
  const close = t.mock.fn(async () => {});
  let resumed = false;
  await using mcp = await connectTasks(
    t,
    async () => {
      await agent("work");
      resumed = true;
    },
    {
      timeoutMs: 100,
      harness: {
        async createSession() {
          return {
            startTurn() {
              started.resolve();
              return { result: late.promise, interrupt };
            },
            close,
          };
        },
      },
    },
  );
  const id = await mcp.start();
  await started.promise;
  await mcp.tasks.cancel(id);
  await mcp.tasks.cancel(id);
  assert.equal(interrupt.mock.callCount(), 1);
  t.mock.timers.tick(100);
  late.resolve("late");
  await t.waitFor(() => assert.equal(close.mock.callCount(), 1));
  assert.equal((await mcp.tasks.get(id)).status, "cancelled");
  assert.equal(resumed, false);
});

for (const legacy of [false, true]) {
  const era = legacy ? "legacy" : "modern";

  test(`${era} URL and form rounds share one input parse and command`, async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "maniple "));
    await using mcp = await connect(
      async () => {
        await exec(process.execPath, [
          "-e",
          'require("node:fs").appendFileSync("count", "x")',
        ]);
        return Promise.all([
          elicit(visit),
          elicit({
            message: "Choose",
            requestedSchema: z.object({ target: z.enum(["dev", "prod"]) }),
          }),
          elicit(confirmation),
        ]);
      },
      { legacy, cwd: dir.path, elicitation: both },
    );
    const questions: string[] = [];
    mcp.client.setRequestHandler("elicitation/create", ({ params }) => {
      questions.push(params.message);
      if (params.mode === "url") {
        assert.equal(params.url, visit.url);
        assert.equal("elicitationId" in params, legacy);
        if ("elicitationId" in params) assert.ok(params.elicitationId);
        assert.ok(!("requestedSchema" in params));
        return { action: "accept", content: { target: "prod" } };
      }
      assert.equal(params.mode, "form");
      if (params.message === "Choose") {
        assert.deepEqual(params.requestedSchema.properties.target, {
          type: "string",
          enum: ["dev", "prod"],
        });
        return { action: "accept", content: { target: "dev" } };
      }
      return { action: "accept" };
    });
    const result = await mcp.client.callTool({ name: "work" });
    assert.deepEqual(result.structuredContent, {
      result: [
        { action: "accept" },
        { action: "accept", content: { target: "dev" } },
        { action: "accept", content: {} },
      ],
    });
    assert.deepEqual(result.content, [
      { type: "text", text: JSON.stringify(result.structuredContent) },
    ]);
    assert.equal(mcp.parses, 1);
    assert.deepEqual(questions, [visit.message, "Choose", "Proceed?"]);
    assert.equal(readFileSync(join(dir.path, "count"), "utf8"), "x");
  });

  test(`${era} only explicit URL support allows URL questions`, async () => {
    const unsupported: (ClientCapabilities["elicitation"] | false)[] = [
      false,
      {},
      { form: {} },
    ];
    for (const elicitation of unsupported) {
      await using mcp = await connect(() => elicit(visit), {
        legacy,
        elicitation,
      });
      const result = await mcp.round();
      assert.equal(result.isError, true);
      assert.deepEqual(result.structuredContent, {
        error: "Client does not support URL elicitation",
      });
    }
    await using forms = await connect(() => elicit(confirmation), {
      legacy,
      elicitation: {},
    });
    forms.client.setRequestHandler("elicitation/create", () => ({
      action: "accept",
    }));
    assert.deepEqual(
      (await forms.client.callTool({ name: "work" })).structuredContent,
      {
        action: "accept",
        content: {},
      },
    );
    await using urls = await connect(() => elicit(confirmation), {
      legacy,
      elicitation: { url: {} },
    });
    assert.deepEqual((await urls.round()).structuredContent, {
      error: "Client does not support form elicitation",
    });
  });

  test(`${era} uncaught validation errors stop queued forms`, async () => {
    const form = {
      message: "Choose",
      requestedSchema: z.object({
        choice: z.string().refine(async () => {
          await new Promise<void>((resolve) => setImmediate(resolve));
          return false;
        }, "Invalid choice"),
      }),
    };
    await using mcp = await connect(
      () => Promise.all([elicit(form), elicit(confirmation)]),
      { legacy },
    );
    const questions: string[] = [];
    mcp.client.setRequestHandler("elicitation/create", ({ params }) => {
      questions.push(params.message);
      return { action: "accept", content: { choice: "invalid" } };
    });
    const result = await mcp.client.callTool({ name: "work" });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.structuredContent), /Invalid choice/);
    assert.deepEqual(questions, ["Choose"]);
  });

  test(`${era} workflows can ask again after catching a form validation error`, async () => {
    await using mcp = await connect(
      async () => {
        await assert.rejects(elicit(confirmation), /Unexpected content/);
        return elicit(confirmation);
      },
      { legacy },
    );
    let questions = 0;
    mcp.client.setRequestHandler("elicitation/create", () =>
      ++questions === 1
        ? { action: "accept", content: { extra: true } }
        : { action: "decline" },
    );
    const result = await mcp.client.callTool({ name: "work" });
    assert.deepEqual(result.structuredContent, { action: "decline" });
    assert.equal(questions, 2);
    assert.equal(mcp.parses, 1);
  });

  for (const [mode, ask] of Object.entries(prompts)) {
    test(`${era} command approvals stay separate from a ${mode} question`, async () => {
      const approve = mode === "form";
      const requested = Promise.withResolvers<void>();
      await using mcp = await connect(
        () => Promise.all([ask(), agent("work")]),
        {
          legacy,
          elicitation: both,
          harness: approvalHarness(requested.resolve),
        },
      );
      const questions: string[] = [];
      mcp.client.setRequestHandler("elicitation/create", async ({ params }) => {
        questions.push(params.message);
        await requested.promise;
        if (params.message === "Run command?") {
          assert.equal(params.mode, "form");
          return { action: approve ? "accept" : "decline" };
        }
        assert.equal(params.mode, mode);
        return { action: approve ? "decline" : "accept" };
      });
      const result = await mcp.client.callTool({ name: "work" });
      assert.deepEqual(result.structuredContent, {
        result: approve
          ? [{ action: "decline" }, "approved"]
          : [{ action: "accept" }, "denied"],
      });
      assert.deepEqual(questions, [
        mode === "url" ? visit.message : confirmation.message,
        "Run command?",
      ]);
    });

    test(`${era} keeps identical ${mode} calls, answers and progress separate`, async () => {
      const first = Promise.withResolvers<{ action: "cancel" }>();
      const asked = Promise.withResolvers<void>();
      let count = 0;
      await using mcp = await connect(
        async () => {
          await progress({ progress: 1 });
          const { action } = await ask();
          await progress({ progress: 2, total: 2, message: action });
          return action;
        },
        { legacy, elicitation: { [mode]: {} } },
      );
      mcp.client.setRequestHandler("elicitation/create", () => {
        if (++count === 1) {
          asked.resolve();
          return first.promise;
        }
        return { action: "decline" };
      });
      const call = (progressToken: string | number) =>
        mcp.client.callTool({ name: "work", _meta: { progressToken } });
      const one = call(0);
      await asked.promise;
      assert.deepEqual((await call("two")).structuredContent, {
        result: "decline",
      });
      first.resolve({ action: "cancel" });
      assert.deepEqual((await one).structuredContent, { result: "cancel" });
      assert.deepEqual(mcp.updates, [
        { progressToken: 0, progress: 1 },
        { progressToken: "two", progress: 1 },
        { progressToken: "two", progress: 2, total: 2, message: "decline" },
        { progressToken: 0, progress: 2, total: 2, message: "cancel" },
      ]);
    });
  }

  test(`${era} skips missing tokens and rejects repeated progress or unsupported forms`, async () => {
    await using mcp = await connect(
      async () => {
        await progress({ progress: 1 });
        await progress({ progress: 1 });
        return elicit(confirmation);
      },
      { legacy, elicitation: false },
    );
    const unsupported = await mcp.round();
    assert.equal(unsupported.isError, true);
    assert.match(
      JSON.stringify(unsupported.structuredContent),
      /does not support form/,
    );
    const repeated = await mcp.round({ _meta: { progressToken: "t" } });
    assert.deepEqual(repeated.structuredContent, {
      error: "Progress must increase",
    });
    assert.deepEqual(mcp.updates, [{ progressToken: "t", progress: 1 }]);
  });

  test(`${era} progress must keep increasing when a form preserves the token`, async () => {
    await using mcp = await connect(
      async () => {
        await progress({ progress: 2 });
        await elicit(confirmation);
        await progress({ progress: 1 });
      },
      { legacy },
    );
    mcp.client.setRequestHandler("elicitation/create", () => ({
      action: "accept",
    }));
    const result = await mcp.client.callTool({
      name: "work",
      _meta: { progressToken: 0 },
    });
    assert.deepEqual(result.structuredContent, {
      error: "Progress must increase",
    });
    assert.deepEqual(mcp.updates, [{ progressToken: 0, progress: 2 }]);
  });

  test(`${era} cancellation interrupts the current turn once and ignores its late success`, async () => {
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<string>();
    const closed = Promise.withResolvers<void>();
    let interrupts = 0;
    let resumed = false;
    await using mcp = await connect(
      async () => {
        await elicit(confirmation);
        await agent("work");
        resumed = true;
      },
      {
        legacy,
        harness: {
          async createSession() {
            return {
              startTurn() {
                started.resolve();
                return {
                  result: reply.promise,
                  async interrupt() {
                    interrupts++;
                    reply.resolve("late");
                  },
                };
              },
              async close() {
                closed.resolve();
              },
            };
          },
        },
      },
    );
    mcp.client.setRequestHandler("elicitation/create", () => ({
      action: "accept",
    }));
    const stop = new AbortController();
    const call = mcp.client.callTool({ name: "work" }, { signal: stop.signal });
    await started.promise;
    stop.abort();
    await assert.rejects(call);
    await closed.promise;
    assert.equal(interrupts, 1);
    assert.equal(resumed, false);
  });
}

test("a modern URL answer cannot be replayed as a form response", async () => {
  await using mcp = await connect(
    () => Promise.all([elicit(visit), elicit(confirmation)]),
    { elicitation: both },
  );
  const url = answer(await mcp.round());
  const form = answer(await mcp.round(url), { action: "decline" });
  await assert.rejects(mcp.round(url), invalid);
  await assert.rejects(
    mcp.round({ ...url, requestState: form.requestState }),
    invalid,
  );
  assert.deepEqual((await mcp.round(form)).structuredContent, {
    result: [{ action: "accept" }, { action: "decline" }],
  });
  await assert.rejects(mcp.round(form), invalid);
  assert.equal(mcp.parses, 1);
});

test("a modern answer must match one live question, tool, caller and arguments", async () => {
  await using mcp = await connect(() => elicit(confirmation));
  const args = { arguments: { issue: "A" } };
  const one = answer(await mcp.round(args));
  const two = answer(await mcp.round(args));
  for (const invalidReply of [
    { ...one, requestState: one.requestState + "x" },
    { ...one, requestState: two.requestState },
    {
      ...one,
      inputResponses: { ...one.inputResponses, ...two.inputResponses },
    },
    { requestState: one.requestState },
    { inputResponses: one.inputResponses },
    { ...one, arguments: { issue: "B" } },
    { ...one, name: "other" },
    {
      ...one,
      _meta: { [CLIENT_INFO_META_KEY]: { name: "other", version: "1" } },
    },
  ])
    await assert.rejects(mcp.round({ ...args, ...invalidReply }), invalid);
  const valid = { ...args, ...one };
  const concurrent = mcp.round(valid);
  await assert.rejects(mcp.round(valid), invalid);
  assert.deepEqual((await concurrent).structuredContent, {
    action: "accept",
    content: {},
  });
  await assert.rejects(mcp.round(valid), invalid);
  assert.ok(!(await mcp.round({ ...args, ...two })).isError);
  assert.equal(mcp.parses, 2);
});

test("modern calls only send progress on the active request", async () => {
  const between = Promise.withResolvers<void>();
  const reported = Promise.withResolvers<void>();
  await using mcp = await connect(async () => {
    await progress({ progress: 1 });
    const answer = elicit(confirmation);
    await between.promise;
    await progress({ progress: 2 });
    reported.resolve();
    await answer;
    await progress({ progress: 1 });
    await elicit(confirmation);
    await progress({ progress: 3 });
  });
  const first = answer(await mcp.round({ _meta: { progressToken: 0 } }));
  between.resolve();
  await reported.promise;
  const second = answer(
    await mcp.round({ ...first, _meta: { progressToken: "next" } }),
  );
  assert.deepEqual((await mcp.round(second)).structuredContent, {
    result: null,
  });
  assert.deepEqual(mcp.updates, [
    { progressToken: 0, progress: 1 },
    { progressToken: "next", progress: 1 },
  ]);
});

test("unsupported schemas and malformed accepted content are workflow errors", async () => {
  await using invalidSchema = await connect(() =>
    elicit({
      message: "Invalid",
      requestedSchema: z.object({ nested: z.object({}) }),
    }),
  );
  const invalid = await invalidSchema.round();
  assert.equal(invalid.isError, true);
  assert.match(JSON.stringify(invalid.structuredContent), /nested/);
  await using mcp = await connect(() => elicit(confirmation));
  const result = await mcp.round(
    answer(await mcp.round(), { action: "accept", content: 1 }),
  );
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result.structuredContent), /object/);
});

test("form state without a deadline remains live after an arbitrary delay", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  await using mcp = await connect(() => elicit(confirmation));
  const retry = answer(await mcp.round());
  t.mock.timers.tick(86_400_000);
  assert.deepEqual((await mcp.round(retry)).structuredContent, {
    action: "accept",
    content: {},
  });
});

for (const [mode, ask] of Object.entries(prompts)) {
  test(`a workflow resumed after a ${mode} question retains its original deadline`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const resumed = Promise.withResolvers<void>();
    await using mcp = await connect(
      async () => {
        await ask();
        resumed.resolve();
        await new Promise(() => {});
      },
      { timeoutMs: 100, elicitation: both },
    );
    const retry = answer(await mcp.round());
    t.mock.timers.tick(60);
    const result = mcp.round(retry);
    await resumed.promise;
    t.mock.timers.tick(40);
    assert.deepEqual((await result).structuredContent, {
      error: 'Workflow "work" timed out after 100 ms',
    });
  });

  test(`an expired or disconnected ${mode} question closes the queue and cannot be replayed`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const disconnect of [false, true]) {
      const stopped = Promise.withResolvers<PromiseSettledResult<unknown>[]>();
      await using mcp = await connect(
        () =>
          Promise.allSettled([ask(), elicit(confirmation)]).then(
            stopped.resolve,
          ),
        { timeoutMs: 100, elicitation: both },
      );
      const retry = answer(await mcp.round());
      if (disconnect) await mcp.client.close();
      else t.mock.timers.tick(100);
      for (const result of await stopped.promise) {
        assert.equal(result.status, "rejected");
        assert.ok(result.reason instanceof Error);
        assert.equal(
          result.reason.name,
          disconnect ? "AbortError" : "TimeoutError",
        );
      }
      if (!disconnect) await assert.rejects(mcp.round(retry), invalid);
      await using other = await connect(() =>
        assert.fail("Unexpected restart"),
      );
      await assert.rejects(other.round(retry), invalid);
      assert.equal(other.parses, 0);
    }
  });
}

test("a nested form timeout leaves its parent running without an orphaned question", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const next = Promise.withResolvers<unknown>();
  await using mcp = await connect(async () => {
    await assert.rejects(child({}), { name: "TimeoutError" });
    await elicit(confirmation).then(next.resolve, next.reject);
  });
  const retry = answer(await mcp.round());
  t.mock.timers.tick(10);
  await assert.rejects(next.promise, /No active request/);
  await assert.rejects(mcp.round(retry), invalid);
});

test("a legacy shim failure stops its pending workflow without waiting for disconnect", async () => {
  const stopped = Promise.withResolvers<unknown>();
  await using mcp = await connect(
    () => elicit(confirmation).catch(stopped.resolve),
    { legacy: true },
  );
  mcp.client.setRequestHandler("elicitation/create", () => {
    throw new Error("Cannot display form");
  });
  const result = await mcp.round();
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result.structuredContent), /Cannot display form/);
  assert.deepEqual(result.content, [
    { type: "text", text: JSON.stringify(result.structuredContent) },
  ]);
  const reason = await stopped.promise;
  assert.ok(reason instanceof Error);
  assert.equal(reason.name, "AbortError");
});

for (const [mode, ask] of Object.entries(prompts)) {
  test(`the legacy ${mode} question stops when the workflow expires or the client cancels`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const cancel of [false, true]) {
      const asked = Promise.withResolvers<AbortSignal>();
      const late = Promise.withResolvers<{ action: "accept" }>();
      let continued = false;
      await using mcp = await connect(
        async () => {
          await ask();
          continued = true;
        },
        { legacy: true, timeoutMs: 100, elicitation: both },
      );
      mcp.client.setRequestHandler("elicitation/create", (_, { mcpReq }) => {
        asked.resolve(mcpReq.signal);
        return late.promise;
      });
      const stop = new AbortController();
      const result = mcp.round({}, stop.signal);
      const signal = await asked.promise;
      if (cancel) {
        stop.abort();
        await assert.rejects(result);
      } else {
        t.mock.timers.tick(100);
        assert.deepEqual((await result).structuredContent, {
          error: 'Workflow "work" timed out after 100 ms',
        });
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(signal.aborted, true);
      late.resolve({ action: "accept" });
      await mcp.client.listTools();
      assert.equal(continued, false);
    }
  });
}

test("legacy clients cannot inject answers into a live form or replay them", async () => {
  const ready = Promise.withResolvers<void>();
  const decision = Promise.withResolvers<{ action: "decline" }>();
  await using mcp = await connect(() => elicit(confirmation), { legacy: true });
  mcp.client.setRequestHandler("elicitation/create", () => {
    ready.resolve();
    return decision.promise;
  });
  const call = mcp.round();
  await ready.promise;
  const requestState = "forged";
  const inputResponses = { field: { action: "accept" } };
  await assert.rejects(mcp.round({ requestState }), invalid);
  await assert.rejects(mcp.round({ inputResponses }), invalid);
  await assert.rejects(mcp.round({ requestState, inputResponses }), invalid);
  decision.resolve({ action: "decline" });
  assert.deepEqual((await call).structuredContent, { action: "decline" });
  await assert.rejects(mcp.round({ requestState, inputResponses }), invalid);
  assert.equal(mcp.parses, 1);
});
