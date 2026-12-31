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
import manifest from "#plugin" with { type: "json" };
import { createCodexClient } from "../src/harnesses/codex/client.ts";
import { createCodexHarness } from "../src/harnesses/codex/codex.ts";
import { agent, session, TimeoutError, z } from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

function project(mode = "normal", replacement = mode) {
  const resources = new AsyncDisposableStack();
  const directory = resources.use(
    mkdtempDisposableSync(join(tmpdir(), "maniple codex ")),
  );
  const cwd = realpathSync(directory.path);
  const log = join(cwd, "messages.jsonl");
  let attempts = 0;
  const harness = resources.use(
    createCodexHarness((project) =>
      createCodexClient(project, [
        process.execPath,
        join(import.meta.dirname, "fixtures", "codex-server.ts"),
        log,
        attempts++ === 0 ? mode : replacement,
      ]),
    ),
  );
  return {
    ...createRuntime({ cwd, harness }),
    harness,
    log,
    messages(method?: string) {
      return readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((m) => !method || m.method === method);
    },
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  };
}

test("a run without sessions never starts Codex", async () => {
  await using runtime = project();
  assert.equal(await runtime.run(async () => "done", {}), "done");
  assert.equal(existsSync(runtime.log), false);
});

test("parallel sessions share one handshake and keep their own thread IDs", async (t) => {
  await using runtime = project("parallel");
  const env = process.env;
  t.after(() => {
    process.env = env;
  });
  process.env = {
    ...env,
    CODEX_HOME: join(runtime.cwd, "profile"),
    CODEX_THREAD_ID: "parent",
    CODEX_SESSION_ID: "parent",
  };

  await runtime.run(async () => {
    const [first, second] = await Promise.all([session(), session()]);
    await first.close();
    await second.close();
  }, {});

  assert.deepEqual(runtime.messages(), [
    {
      args: ["app-server", "--stdio"],
      cwd: runtime.cwd,
      localProfile: true,
      parentThread: false,
      parentSession: false,
    },
    {
      id: 1,
      method: "initialize",
      params: {
        clientInfo: {
          name: "maniple",
          title: "Maniple",
          version: manifest.version,
        },
        capabilities: null,
      },
    },
    { method: "initialized" },
    {
      id: 2,
      method: "thread/start",
      params: { cwd: runtime.cwd, ephemeral: true },
    },
    {
      id: 3,
      method: "thread/start",
      params: { cwd: runtime.cwd, ephemeral: true },
    },
    { id: 4, method: "thread/unsubscribe", params: { threadId: "thread-1" } },
    { id: 5, method: "thread/unsubscribe", params: { threadId: "thread-2" } },
  ]);
  assert.equal(process.env.CODEX_THREAD_ID, "parent");
  assert.equal(process.env.CODEX_SESSION_ID, "parent");
});

test("failed initialization rejects all waiters and allows a fresh session", async () => {
  await using runtime = project("reject", "normal");
  await Promise.all([
    assert.rejects(runtime.createSession(), /Initialization failed/),
    assert.rejects(runtime.createSession(), /Initialization failed/),
  ]);
  assert.deepEqual(
    runtime
      .messages()
      .slice(1)
      .map((m) => m.method),
    ["initialize"],
  );
  assert.equal(await runtime.run(() => agent("retry"), {}), "retry");
  assert.equal(runtime.messages("initialize").length, 2);
  assert.equal(runtime.messages("turn/start").length, 1);
});

test("a missing executable propagates the spawn error", async () => {
  await using harness = createCodexHarness((cwd) =>
    createCodexClient(cwd, [join(cwd, "missing-codex")]),
  );
  await assert.rejects(harness.createSession({ cwd: import.meta.dirname }), {
    code: "ENOENT",
  });
});

test("a broken handshake rejects the pending session", async () => {
  for (const [mode, error] of [
    ["disconnect", /closed stdout/],
    ["malformed", /Invalid Codex App Server message/],
  ] as const) {
    await using runtime = project(mode);
    await assert.rejects(runtime.createSession(), error);
  }
});

test("the harness stays bound to its first project and rejects use after disposal", async () => {
  await using runtime = project();
  const first = await runtime.createSession();
  await first.close();
  await assert.rejects(
    runtime.harness.createSession({ cwd: tmpdir() }),
    /single project/,
  );
  await runtime.harness[Symbol.asyncDispose]();
  await assert.rejects(runtime.createSession(), /closed/);
});

test("a one-shot call gets its own thread alongside a session", async () => {
  await using runtime = project();
  await runtime.run(async () => {
    await using worker = await session();
    await worker.run("one");
    await agent("two");
    await worker.run("three");
  }, {});
  assert.deepEqual(
    runtime.messages("turn/start").map((m) => m.params.threadId),
    ["thread-1", "thread-2", "thread-1"],
  );
});

test("rejected threads are released once without a prompt", async () => {
  for (const mode of [
    "persistent",
    "parent",
    "fork",
    "history",
    "invalid-and-reject-close",
  ]) {
    await using runtime = project(mode);
    await assert.rejects(
      runtime.run(() => agent("blocked"), {}),
      z.ZodError,
    );
    const sent = runtime.messages().filter((m) => m.params?.threadId);
    assert.deepEqual(
      sent.map((m) => m.method),
      ["thread/unsubscribe"],
      mode,
    );
    assert.equal(sent[0].params.threadId, "thread-1");
  }
});

test("parallel turns keep their replies when the second thread finishes first", async () => {
  await using runtime = project("interleaved");
  const replies = await runtime.run(async () => {
    const first = await session();
    const second = await session();
    return Promise.all([first.run("one"), second.run("two")]);
  }, {});
  assert.deepEqual(replies, ["one", "two"]);
});

test("a malformed turn completion rejects only the affected thread", async () => {
  await using runtime = project("interleaved");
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
  await using runtime = project("early");
  assert.equal(
    await runtime.run(() => agent("early reply"), {}),
    "early reply",
  );
});

test("a reused thread ignores late events and selects the final agent message", async () => {
  await using runtime = project();
  await runtime.run(async () => {
    await using worker = await session();
    assert.equal(await worker.run("phases"), "final");
    assert.equal(await worker.run("late events"), "current");
    assert.equal(await worker.run("legacy"), "last");
  }, {});
  const starts = runtime.messages("turn/start");
  assert.deepEqual(
    starts.map((m) => m.params),
    ["phases", "late events", "legacy"].map((text) => ({
      threadId: "thread-1",
      input: [{ type: "text", text, text_elements: [] }],
    })),
  );
});

test("Codex receives the input schema for one turn and the SDK validates the reply", async () => {
  await using runtime = project();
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
  const starts = runtime.messages("turn/start");
  const schema = z.toJSONSchema(output, { io: "input" });
  assert.deepEqual(
    starts.map((m) => m.params.outputSchema),
    [schema, undefined, schema, schema],
  );
});

test("failed, interrupted and incomplete turns reject and release the thread", async () => {
  await using runtime = project();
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
  await using runtime = project("approvals");
  assert.equal(await runtime.run(() => agent("check"), {}), "continued");
  const messages = runtime.messages();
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
  await using runtime = project();
  const worker = await runtime.createSession();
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
  const requests = runtime.messages("turn/interrupt");
  assert.deepEqual(
    requests.map((m) => m.params),
    [
      { threadId: "thread-1", turnId: "turn-1" },
      { threadId: "thread-1", turnId: "turn-2" },
    ],
  );
});

test("a turn completed before its start response needs no interrupt", async () => {
  await using runtime = project("early");
  const worker = await runtime.createSession();
  const result = worker.run("done");
  await worker.interrupt();
  assert.equal(await result, "done");
  await worker.close();
  assert.equal(runtime.messages("turn/interrupt").length, 0);
});

test("interrupting one active thread leaves another running", async () => {
  await using runtime = project();
  const first = await runtime.createSession();
  const second = await runtime.createSession();
  const other = first.run("hold");
  const cancelled = assert.rejects(second.run("hold"), { name: "AbortError" });
  await Promise.all([second.interrupt(), cancelled]);
  await second.run("release");
  assert.equal(await other, "finished");
  await Promise.all([first.close(), second.close()]);
});

test("a turn timeout interrupts only the selected Codex thread", async (t) => {
  await using runtime = project();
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
  const interrupts = runtime.messages("turn/interrupt");
  assert.equal(interrupts.length, 1);
  assert.equal(interrupts[0].params.threadId, "thread-1");
});

test("cancelling a run interrupts only its active agent and session turns", async (t) => {
  await using runtime = project();
  const controller = new AbortController();
  const next = t.mock.fn();
  const first = runtime.run(
    async () => {
      const worker = await session();
      await Promise.all([worker.run("hold"), agent("hold")]);
      next();
    },
    {},
    controller.signal,
  );
  const threads = (method: string) =>
    runtime
      .messages(method)
      .map((message) => message.params.threadId)
      .sort();
  await t.waitFor(() => assert.equal(threads("turn/start").length, 2));
  const targets = threads("turn/start");
  const second = runtime.run(() => agent("hold"), {});
  await t.waitFor(() => assert.equal(threads("turn/start").length, 3));

  controller.abort();
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  assert.deepEqual(threads("turn/interrupt"), targets);
  assert.deepEqual(threads("thread/unsubscribe"), targets);
  assert.equal(next.mock.callCount(), 0);
  await runtime.run(() => agent("release"), {});
  assert.equal(await second, "finished");
});

test("parallel failure interrupts only its own siblings and drains their sessions", async (t) => {
  await using runtime = project();
  const other = runtime.run(() => agent("hold"), {});
  const sent = (method: string) =>
    runtime
      .messages(method)
      .map((m) => m.params.threadId)
      .sort();
  await t.waitFor(() => assert.equal(sent("turn/start").length, 1));
  const failure = Promise.withResolvers<never>();
  const running = runtime.run(async () => {
    const worker = await session();
    await Promise.all([agent("hold"), worker.run("hold"), failure.promise]);
  }, {});
  await t.waitFor(() => assert.equal(sent("turn/start").length, 3));
  failure.reject(new Error("Review failed"));
  await assert.rejects(running, /Review failed/);
  assert.deepEqual(sent("turn/interrupt"), ["thread-2", "thread-3"]);
  assert.deepEqual(sent("thread/unsubscribe"), ["thread-2", "thread-3"]);
  await runtime.run(() => agent("release"), {});
  assert.equal(await other, "finished");
});

test("a late Codex reply cannot resume a cancelled workflow", async (t) => {
  await using runtime = project("reject-interrupt");
  const controller = new AbortController();
  const next = t.mock.fn();
  const running = runtime.run(
    async () => {
      await agent("hold");
      next();
    },
    {},
    controller.signal,
  );
  await t.waitFor(() => assert.ok(runtime.messages("turn/start").length));
  controller.abort();
  await t.waitFor(() => assert.ok(runtime.messages("turn/interrupt").length));
  assert.equal(runtime.messages("thread/unsubscribe").length, 0);
  const cancelled = assert.rejects(running, { name: "AbortError" });
  await runtime.run(() => agent("release"), {});
  await cancelled;
  assert.equal(next.mock.callCount(), 0);
});

test("the turn outcome is independent of the interrupt RPC result", async () => {
  for (const mode of ["finish-after-interrupt", "reject-interrupt"]) {
    await using runtime = project(mode);
    const worker = await runtime.createSession();
    const result = worker.run("hold");
    const other = await runtime.createSession();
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
  await using runtime = project();
  const worker = await runtime.createSession();
  const other = await runtime.createSession();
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
  const methods = runtime
    .messages()
    .filter((m) => m.params?.threadId === "thread-1");
  assert.deepEqual(
    methods.map((m) => m.method),
    ["turn/start", "thread/unsubscribe"],
  );
});

test("one-shot calls report the turn error before a close error", async () => {
  await using runtime = project("reject-close");
  await runtime.run(async () => {
    await assert.rejects(agent("failed"), /Model unavailable/);
    await assert.rejects(agent("ok"), /Close failed/);
  }, {});
  assert.deepEqual(
    runtime.messages("thread/unsubscribe").map((m) => m.params.threadId),
    ["thread-1", "thread-2"],
  );
});

test("cleanup reports a close error only to the caller that initiated it", async () => {
  await using runtime = project("reject-close");
  await runtime.run(async () => {
    const worker = await session();
    await assert.rejects(worker.close(), /Close failed/);
  }, {});
  await assert.rejects(
    runtime.run(() => session(), {}),
    /Close failed/,
  );
});

test("a closing session can still interrupt its turn and release an absent thread", async () => {
  for (const mode of ["notSubscribed", "notLoaded"]) {
    await using runtime = project(mode);
    const worker = await runtime.createSession();
    const result = assert.rejects(worker.run("hold"), { name: "AbortError" });
    const closing = worker.close();
    await Promise.all([result, closing, worker.interrupt()]);
  }
});

test("disposing the harness rejects active turns and lets sessions close locally", async () => {
  await using runtime = project();
  const worker = await runtime.createSession();
  const pending = assert.rejects(worker.run("hold"), /Codex client is closed/);
  const idle = await runtime.createSession();
  await Promise.all([runtime.harness[Symbol.asyncDispose](), pending]);
  await Promise.all([worker.close(), idle.close()]);
  await assert.rejects(runtime.createSession(), /harness is closed/);
});

test("process exit rejects active turns and pending RPCs without masking the failure on close", async () => {
  await using runtime = project();
  const worker = await runtime.createSession();
  const pending = worker.run("hold");
  const other = await runtime.createSession();
  const stopped = /Codex App Server (closed stdout|exited)/;
  await Promise.all([
    assert.rejects(pending, stopped),
    assert.rejects(other.run("exit before start"), stopped),
    assert.rejects(other.interrupt(), stopped),
  ]);
  await assert.rejects(worker.run("late"), stopped);
  await Promise.all([worker.close(), other.close()]);
  assert.equal(runtime.messages("thread/unsubscribe").length, 0);
  const replies = await runtime.run(
    () => Promise.all([agent("one"), agent("two")]),
    {},
  );
  assert.deepEqual(replies, ["one", "two"]);
  assert.equal(runtime.messages("initialize").length, 2);
  assert.equal(runtime.messages("turn/start").length, 4);
  assert.equal(runtime.messages("thread/unsubscribe").length, 2);
});

test("process exit during interruption rejects the interrupt and the turn", async () => {
  await using runtime = project("exit-on-interrupt");
  const worker = await runtime.createSession();
  const stopped = /Codex App Server (closed stdout|exited)/;
  await Promise.all([
    assert.rejects(worker.run("hold"), stopped),
    assert.rejects(worker.interrupt(), stopped),
    worker.close(),
  ]);
});
