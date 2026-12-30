import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createCodexHarness } from "../src/harnesses/codex/codex.ts";
import { agent, session, TimeoutError, z } from "../src/index.ts";
import { createRunRegistry } from "../src/runtime/runs.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

function project() {
  const directory = mkdtempDisposableSync(join(tmpdir(), "maniple codex "));
  const cwd = realpathSync(directory.path);
  const log = join(cwd, "messages.jsonl");
  return {
    cwd,
    log,
    harness(
      mode = "normal",
      options: Parameters<typeof createCodexHarness>[0] = {},
    ) {
      return createCodexHarness({
        ...options,
        command: [
          process.execPath,
          join(import.meta.dirname, "fixtures", "codex-server.ts"),
          log,
          mode,
        ],
      });
    },
    messages() {
      return readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    },
    [Symbol.dispose]: () => directory.remove(),
  };
}

test("a run without sessions never starts Codex", async () => {
  using dir = project();
  {
    await using harness = dir.harness();
    const runtime = createRuntime({ cwd: dir.cwd, harness });
    assert.equal(await runtime.run(async () => "done", {}), "done");
  }
  assert.equal(existsSync(dir.log), false);
});

test("parallel sessions share one handshake and keep their own thread IDs", async (t) => {
  using dir = project();
  const env = process.env;
  t.after(() => {
    process.env = env;
  });
  process.env = {
    ...env,
    CODEX_HOME: join(dir.cwd, "profile"),
    CODEX_THREAD_ID: "parent",
    CODEX_SESSION_ID: "parent",
  };

  await using harness = dir.harness("parallel");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    const [first, second] = await Promise.all([session(), session()]);
    await first.close();
    await second.close();
  }, {});

  assert.deepEqual(dir.messages(), [
    {
      args: ["app-server", "--stdio"],
      cwd: dir.cwd,
      localProfile: true,
      parentThread: false,
      parentSession: false,
    },
    {
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "maniple", title: "Maniple", version: "0.1.0" },
        capabilities: null,
      },
    },
    { method: "initialized" },
    {
      id: 2,
      method: "thread/start",
      params: { cwd: dir.cwd, ephemeral: true },
    },
    {
      id: 3,
      method: "thread/start",
      params: { cwd: dir.cwd, ephemeral: true },
    },
    { id: 4, method: "thread/unsubscribe", params: { threadId: "thread-1" } },
    { id: 5, method: "thread/unsubscribe", params: { threadId: "thread-2" } },
  ]);
  assert.equal(process.env.CODEX_THREAD_ID, "parent");
  assert.equal(process.env.CODEX_SESSION_ID, "parent");
});

test("failed initialization rejects all waiters before thread creation", async () => {
  using dir = project();
  await using harness = dir.harness("reject");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await Promise.all([
    assert.rejects(runtime.createSession(), /Initialization failed/),
    assert.rejects(runtime.createSession(), /Initialization failed/),
  ]);
  assert.deepEqual(
    dir
      .messages()
      .slice(1)
      .map((m) => m.method),
    ["initialize"],
  );
});

test("a missing executable propagates the spawn error", async () => {
  using dir = project();
  await using harness = createCodexHarness({
    command: [join(dir.cwd, "missing-codex")],
  });
  await assert.rejects(harness.createSession({ cwd: dir.cwd }), {
    code: "ENOENT",
  });
});

test("a broken handshake rejects the pending session", async () => {
  using dir = project();
  for (const [mode, error] of [
    ["disconnect", /closed stdout/],
    ["malformed", /Invalid Codex App Server message/],
  ] as const) {
    await using harness = dir.harness(mode);
    await assert.rejects(harness.createSession({ cwd: dir.cwd }), error);
  }
});

test("the harness stays bound to its first project and rejects use after disposal", async () => {
  using dir = project();
  const harness = dir.harness();
  try {
    const first = await harness.createSession({ cwd: dir.cwd });
    await first.close();
    await assert.rejects(
      harness.createSession({ cwd: tmpdir() }),
      /single project/,
    );
  } finally {
    await harness[Symbol.asyncDispose]();
  }
  await assert.rejects(harness.createSession({ cwd: dir.cwd }), /closed/);
});

test("only fresh ephemeral threads are accepted", async () => {
  using dir = project();
  for (const mode of ["persistent", "parent", "fork", "history"]) {
    await using harness = dir.harness(mode);
    await assert.rejects(harness.createSession({ cwd: dir.cwd }), z.ZodError);
  }
});

test("read-only overrides apply to every thread before its first turn", async () => {
  using dir = project();
  const ids: string[] = [];
  await using harness = dir.harness("normal", {
    sandbox: "read-only",
    approvalPolicy: "never",
    onThreadStart({ id, instructionSources }) {
      assert.deepEqual(instructionSources, [join(dir.cwd, "AGENTS.md")]);
      ids.push(id);
    },
  });
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    await using worker = await session();
    assert.deepEqual(ids, ["thread-1"]);
    await worker.run("one");
    await agent("two");
  }, {});
  assert.deepEqual(ids, ["thread-1", "thread-2"]);
  const starts = dir.messages().filter((m) => m.method === "thread/start");
  for (const { params } of starts) {
    assert.equal(params.sandbox, "read-only");
    assert.equal(params.approvalPolicy, "never");
  }
});

test("unconfirmed permissions release the thread before sending a prompt", async () => {
  for (const mode of ["missing-policy", "writable", "approvals-enabled"]) {
    using dir = project();
    await using harness = dir.harness(mode, {
      sandbox: "read-only",
      approvalPolicy: "never",
    });
    const runtime = createRuntime({ cwd: dir.cwd, harness });
    await assert.rejects(
      runtime.run(() => agent("blocked"), {}),
      /did not confirm/,
    );
    const messages = dir.messages();
    assert.ok(!messages.some((m) => m.method === "turn/start"));
    assert.equal(messages.at(-1).method, "thread/unsubscribe");
  }
});

test("parallel turns keep their replies when the second thread finishes first", async () => {
  using dir = project();
  await using harness = dir.harness("interleaved");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  const replies = await runtime.run(async () => {
    const first = await session();
    const second = await session();
    return Promise.all([first.run("one"), second.run("two")]);
  }, {});
  assert.deepEqual(replies, ["one", "two"]);
});

test("a malformed turn completion rejects only the affected thread", async () => {
  using dir = project();
  await using harness = dir.harness("interleaved");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    const first = await session();
    const second = await session();
    const [reply] = await Promise.all([
      first.run("unaffected"),
      assert.rejects(second.run("malformed turn"), z.ZodError),
    ]);
    assert.equal(reply, "unaffected");
  }, {});
});

test("a turn receives notifications sent before its start response", async () => {
  using dir = project();
  await using harness = dir.harness("early");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  assert.equal(
    await runtime.run(() => agent("early reply"), {}),
    "early reply",
  );
});

test("a reused thread ignores late events and selects the final agent message", async () => {
  using dir = project();
  await using harness = dir.harness();
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    await using worker = await session();
    assert.equal(await worker.run("phases"), "final");
    assert.equal(await worker.run("late events"), "current");
    assert.equal(await worker.run("legacy"), "last");
  }, {});
  const starts = dir.messages().filter((m) => m.method === "turn/start");
  assert.deepEqual(
    starts.map((m) => m.params),
    ["phases", "late events", "legacy"].map((text) => ({
      threadId: "thread-1",
      input: [{ type: "text", text, text_elements: [] }],
    })),
  );
});

test("Codex receives the input schema for one turn and the SDK validates the reply", async () => {
  using dir = project();
  await using harness = dir.harness();
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  const output = z
    .object({ approved: z.boolean() })
    .transform(async (value) => value.approved);
  await runtime.run(async () => {
    await using reviewer = await session();
    const prompt = '{"approved":false}';
    assert.equal(await reviewer.run({ prompt, output }), false);
    assert.equal(await reviewer.run("plain"), "plain");
    await assert.rejects(agent({ prompt: "{}", output }), z.ZodError);
    await assert.rejects(
      agent({ prompt: "invalid JSON", output }),
      SyntaxError,
    );
  }, {});
  const starts = dir.messages().filter((m) => m.method === "turn/start");
  const schema = z.toJSONSchema(output, { io: "input" });
  assert.deepEqual(
    starts.map((m) => m.params.outputSchema),
    [schema, undefined, schema, schema],
  );
});

test("failed, interrupted and incomplete turns reject and release the thread", async () => {
  using dir = project();
  await using harness = dir.harness();
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    await using worker = await session();
    await assert.rejects(worker.run("reject start"), /Start refused/);
    await assert.rejects(worker.run("failed"), /Model unavailable/);
    await assert.rejects(worker.run("interrupted"), { name: "AbortError" });
    await assert.rejects(worker.run("no reply"), /without a final reply/);
    assert.equal(await worker.run("recovered"), "recovered");
  }, {});
});

test("server requests receive denials without consuming a pending RPC or blocking the turn", async () => {
  using dir = project();
  await using harness = dir.harness("approvals");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  assert.equal(await runtime.run(() => agent("check"), {}), "continued");
  const messages = dir.messages();
  const start = messages.find((m) => m.method === "turn/start");
  assert.deepEqual(
    messages.filter((m) => m.result || m.error),
    [
      { id: start.id, result: { decision: "decline" } },
      { id: "file", result: { decision: "decline" } },
      { id: "permissions", result: { permissions: {}, scope: "turn" } },
      {
        id: "unknown",
        error: { code: -32601, message: "Unsupported method: unknown/request" },
      },
    ],
  );
});

test("an immediate interrupt waits for the turn ID and sends one request per turn", async () => {
  using dir = project();
  await using harness = dir.harness();
  const worker = await harness.createSession({ cwd: dir.cwd });
  await worker.interrupt();
  for (let i = 0; i < 2; i++) {
    const result = assert.rejects(worker.run("hold"), { name: "AbortError" });
    const interrupt = worker.interrupt();
    assert.equal(worker.interrupt(), interrupt);
    await Promise.all([interrupt, result]);
    await worker.interrupt();
  }
  assert.equal(await worker.run("retry"), "retry");
  await worker.close();
  const requests = dir.messages().filter((m) => m.method === "turn/interrupt");
  assert.deepEqual(
    requests.map((m) => m.params),
    [
      { threadId: "thread-1", turnId: "turn-1" },
      { threadId: "thread-1", turnId: "turn-2" },
    ],
  );
});

test("a turn completed before its start response needs no interrupt", async () => {
  using dir = project();
  await using harness = dir.harness("early");
  const worker = await harness.createSession({ cwd: dir.cwd });
  const result = worker.run("done");
  await worker.interrupt();
  assert.equal(await result, "done");
  await worker.close();
  assert.ok(!dir.messages().some((m) => m.method === "turn/interrupt"));
});

test("interrupting one active thread leaves another running", async () => {
  using dir = project();
  await using harness = dir.harness();
  const first = await harness.createSession({ cwd: dir.cwd });
  const second = await harness.createSession({ cwd: dir.cwd });
  const other = first.run("hold");
  const cancelled = assert.rejects(second.run("hold"), { name: "AbortError" });
  await Promise.all([second.interrupt(), cancelled]);
  await second.run("release");
  assert.equal(await other, "finished");
  await Promise.all([first.close(), second.close()]);
});

test("a turn timeout interrupts only the selected Codex thread", async (t) => {
  using dir = project();
  await using harness = dir.harness();
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  await runtime.run(async () => {
    await using worker = await session();
    await using other = await session();
    const pending = other.run("hold");
    await assert.rejects(worker.run("hold", { timeoutMs: 50 }), TimeoutError);
    await t.waitFor(async () =>
      assert.equal(await worker.run("release"), "released"),
    );
    assert.equal(await pending, "finished");
  }, {});
  const interrupts = dir
    .messages()
    .filter((m) => m.method === "turn/interrupt");
  assert.equal(interrupts.length, 1);
  assert.equal(interrupts[0].params.threadId, "thread-1");
});

test("cancelling a run interrupts only its active agent and session turns", async (t) => {
  using dir = project();
  await using harness = dir.harness();
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  const runs = createRunRegistry(runtime);
  const next = t.mock.fn();
  const first = runs.start(async () => {
    const worker = await session();
    await Promise.all([worker.run("hold"), agent("hold")]);
    next();
  }, {});
  const threads = (method: string) =>
    dir
      .messages()
      .filter((message) => message.method === method)
      .map((message) => message.params.threadId)
      .sort();
  await t.waitFor(() => assert.equal(threads("turn/start").length, 2));
  const targets = threads("turn/start");
  const second = runs.start(() => agent("hold"), {});
  await t.waitFor(() => assert.equal(threads("turn/start").length, 3));

  assert.deepEqual(runs.cancel(first), { status: "cancelling" });
  assert.deepEqual(runs.cancel(first), { status: "cancelling" });
  await t.waitFor(() =>
    assert.deepEqual(runs.get(first), { status: "cancelled" }),
  );
  assert.deepEqual(threads("turn/interrupt"), targets);
  assert.deepEqual(threads("thread/unsubscribe"), targets);
  assert.equal(next.mock.callCount(), 0);
  assert.deepEqual(runs.get(second), { status: "running" });
  await runtime.run(() => agent("release"), {});
  await t.waitFor(() =>
    assert.deepEqual(runs.get(second), {
      status: "completed",
      result: "finished",
    }),
  );
});

test("a late Codex reply cannot resume a cancelled workflow", async (t) => {
  using dir = project();
  await using harness = dir.harness("reject-interrupt");
  const runtime = createRuntime({ cwd: dir.cwd, harness });
  const runs = createRunRegistry(runtime);
  const next = t.mock.fn();
  const id = runs.start(async () => {
    await agent("hold");
    next();
  }, {});
  const received = (method: string) =>
    dir.messages().some((message) => message.method === method);
  await t.waitFor(() => assert.ok(received("turn/start")));
  runs.cancel(id);
  await t.waitFor(() => assert.ok(received("turn/interrupt")));
  assert.deepEqual(runs.get(id), { status: "cancelling" });
  await runtime.run(() => agent("release"), {});
  await t.waitFor(() =>
    assert.deepEqual(runs.get(id), { status: "cancelled" }),
  );
  assert.equal(next.mock.callCount(), 0);
});

test("the turn outcome is independent of the interrupt RPC result", async () => {
  using dir = project();
  for (const mode of ["finish-after-interrupt", "reject-interrupt"]) {
    await using harness = dir.harness(mode);
    const worker = await harness.createSession({ cwd: dir.cwd });
    const result = worker.run("hold");
    const other = await harness.createSession({ cwd: dir.cwd });
    if (mode === "reject-interrupt") {
      await assert.rejects(worker.interrupt(), /Interrupt refused/);
    } else {
      await worker.interrupt();
    }
    await assert.rejects(worker.run("overlap"), /active turn/);
    await other.run("release");
    assert.equal(await result, "finished");
    await Promise.all([worker.close(), other.close()]);
  }
});

test("close blocks new turns immediately and unsubscribes once after completion", async () => {
  using dir = project();
  await using harness = dir.harness();
  const worker = await harness.createSession({ cwd: dir.cwd });
  const other = await harness.createSession({ cwd: dir.cwd });
  const result = worker.run("hold");
  const closing = worker.close();
  assert.equal(worker.close(), closing);
  await assert.rejects(worker.run("during close"), /closed/);
  await other.run("release");
  assert.equal(await result, "finished");
  await closing;
  await worker.close();
  await assert.rejects(worker.run("after close"), /closed/);
  await worker.interrupt();
  await other.close();
  const methods = dir
    .messages()
    .filter((m) => m.params?.threadId === "thread-1");
  assert.deepEqual(
    methods.map((m) => m.method),
    ["turn/start", "thread/unsubscribe"],
  );
});

test("a closing session can still interrupt its turn and release an absent thread", async () => {
  using dir = project();
  for (const mode of ["notSubscribed", "notLoaded"]) {
    await using harness = dir.harness(mode);
    const worker = await harness.createSession({ cwd: dir.cwd });
    const result = assert.rejects(worker.run("hold"), { name: "AbortError" });
    const closing = worker.close();
    await Promise.all([result, closing, worker.interrupt()]);
  }
});

test("disposing the harness rejects active turns and lets sessions close locally", async () => {
  using dir = project();
  await using harness = dir.harness();
  const worker = await harness.createSession({ cwd: dir.cwd });
  const pending = assert.rejects(worker.run("hold"), /Codex client is closed/);
  const idle = await harness.createSession({ cwd: dir.cwd });
  await Promise.all([harness[Symbol.asyncDispose](), pending]);
  await Promise.all([worker.close(), idle.close()]);
  await assert.rejects(
    harness.createSession({ cwd: dir.cwd }),
    /harness is closed/,
  );
});

test("process exit rejects active turns and pending RPCs without masking the failure on close", async () => {
  using dir = project();
  await using harness = dir.harness();
  const worker = await harness.createSession({ cwd: dir.cwd });
  const pending = worker.run("hold");
  const other = await harness.createSession({ cwd: dir.cwd });
  const stopped = /Codex App Server (closed stdout|exited)/;
  await Promise.all([
    assert.rejects(pending, stopped),
    assert.rejects(other.run("exit before start"), stopped),
    assert.rejects(other.interrupt(), stopped),
  ]);
  await assert.rejects(worker.run("late"), stopped);
  await assert.rejects(harness.createSession({ cwd: dir.cwd }), stopped);
  await Promise.all([worker.close(), other.close()]);
  assert.ok(!dir.messages().some((m) => m.method === "thread/unsubscribe"));
});

test("process exit during interruption rejects the interrupt and the turn", async () => {
  using dir = project();
  await using harness = dir.harness("exit-on-interrupt");
  const worker = await harness.createSession({ cwd: dir.cwd });
  const stopped = /Codex App Server (closed stdout|exited)/;
  await Promise.all([
    assert.rejects(worker.run("hold"), stopped),
    assert.rejects(worker.interrupt(), stopped),
    worker.close(),
  ]);
});
