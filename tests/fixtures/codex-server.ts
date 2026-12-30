import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const [log, mode, ...args] = process.argv.slice(2);
const record = (event: unknown) =>
  appendFileSync(log, JSON.stringify(event) + "\n");
const send = (message: unknown) =>
  process.stdout.write(JSON.stringify(message) + "\n");

record({
  args,
  cwd: process.cwd(),
  localProfile: process.env.CODEX_HOME === join(process.cwd(), "profile"),
  parentThread: "CODEX_THREAD_ID" in process.env,
  parentSession: "CODEX_SESSION_ID" in process.env,
});

// Bound the test if a client waits for a response it never requested.
setTimeout(() => process.exit(1), 5000).unref();
let count = 0;
const waiting: unknown[] = [];
let turnCount = 0;
let finishFirst: (() => void) | undefined;
let afterApprovals: (() => void) | undefined;
const held = new Map<
  string,
  { turnId: string; finish(status?: string): void }
>();

function startTurn(id: number, threadId: string, prompt: string) {
  // Reuse a turn ID across threads to exercise both routing keys.
  const turnId = mode === "interleaved" ? "shared" : `turn-${++turnCount}`;
  const ids = { threadId, turnId };
  const acknowledge = () =>
    send({ id, result: { turn: { id: turnId, status: "inProgress" } } });
  const reply = (text: string, phase: string | null = "final_answer") =>
    send({
      method: "item/completed",
      params: { ...ids, item: { type: "agentMessage", text, phase } },
    });
  const finish = (status = "completed", message?: string) =>
    send({
      method: "turn/completed",
      params: {
        threadId,
        turn: { id: turnId, status, error: message ? { message } : null },
      },
    });

  if (mode === "approvals") {
    // The first server request intentionally shares the pending client RPC ID.
    send({ id, method: "item/commandExecution/requestApproval", params: ids });
    send({
      id: "file",
      method: "item/fileChange/requestApproval",
      params: ids,
    });
    send({
      id: "permissions",
      method: "item/permissions/requestApproval",
      params: ids,
    });
    send({ id: "unknown", method: "unknown/request", params: ids });
    afterApprovals = () => {
      acknowledge();
      reply("continued");
      finish();
    };
    return;
  }

  if (mode === "early") {
    reply(prompt);
    finish();
    acknowledge();
    return;
  }
  if (prompt === "reject start") {
    send({ id, error: { code: -32000, message: "Start refused" } });
    return;
  }
  if (prompt === "exit before start") process.exit(1);

  acknowledge();
  if (mode === "interleaved") {
    reply(prompt);
    if (!finishFirst) {
      finishFirst = finish;
      return;
    }
    finish(prompt === "malformed turn" ? "invalid" : "completed");
    finishFirst();
    finishFirst = undefined;
    return;
  }

  switch (prompt) {
    case "hold":
      reply("finished");
      held.set(threadId, { turnId, finish });
      return;
    case "release":
      for (const turn of held.values()) turn.finish();
      held.clear();
      reply("released");
      break;
    case "phases":
      send({
        method: "error",
        params: { ...ids, willRetry: true, error: { message: "Retrying" } },
      });
      send({
        method: "item/agentMessage/delta",
        params: { ...ids, delta: "fragment" },
      });
      reply("working", "commentary");
      reply("draft", "partial_answer");
      reply("final");
      reply("unphased", null);
      break;
    case "legacy":
      reply("first", null);
      reply("last", null);
      reply("update", "commentary");
      send({
        method: "item/completed",
        params: { ...ids, item: { type: "reasoning", text: "ignored" } },
      });
      break;
    case "late events":
      reply("current");
      send({
        method: "item/completed",
        params: {
          threadId,
          turnId: "turn-1",
          item: { type: "agentMessage", phase: "final_answer", text: "stale" },
        },
      });
      send({
        method: "turn/completed",
        params: { threadId, turn: { id: "turn-1", status: "failed" } },
      });
      break;
    case "no reply":
      reply("working", "commentary");
      reply("draft", "partial_answer");
      break;
    case "failed":
      reply("discard");
      finish("failed", "Model unavailable");
      return;
    case "interrupted":
      reply("discard");
      finish("interrupted");
      return;
    default:
      reply(prompt);
  }
  finish();
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  record(message);
  const { id, method } = message;
  switch (method) {
    case undefined:
      if (!afterApprovals) throw new Error("Unexpected client reply");
      if (id === "unknown") {
        afterApprovals();
        afterApprovals = undefined;
      }
      break;
    case "initialize":
      if (mode === "disconnect") {
        process.stdout.end();
        break;
      }
      if (mode === "reject") {
        send({ id, error: { code: -32000, message: "Initialization failed" } });
      } else if (mode === "malformed") {
        process.stdout.write("invalid JSON\n");
      } else {
        send({ id, result: { userAgent: "fake-codex" } });
      }
      break;
    case "initialized":
      break;
    case "thread/start": {
      const thread = {
        id: `thread-${++count}`,
        ephemeral: mode !== "persistent",
        parentThreadId: mode === "parent" ? "parent" : null,
        forkedFromId: mode === "fork" ? "fork" : null,
        turns: mode === "history" ? [{}] : [],
      };
      send({ method: "thread/started", params: { thread } });
      const settings =
        mode === "missing-policy"
          ? {}
          : {
              sandbox: {
                type:
                  message.params.sandbox === "read-only" && mode !== "writable"
                    ? "readOnly"
                    : "workspaceWrite",
              },
              approvalPolicy:
                mode === "approvals-enabled"
                  ? "on-request"
                  : message.params.approvalPolicy,
              instructionSources: [join(process.cwd(), "AGENTS.md")],
            };
      waiting.push({ id, result: { thread, ...settings } });
      if (mode === "parallel" && count === 1) break;
      while (waiting.length) send(waiting.pop());
      break;
    }
    case "turn/start":
      startTurn(id, message.params.threadId, message.params.input[0].text);
      break;
    case "turn/interrupt": {
      const { threadId, turnId } = message.params;
      const turn = held.get(threadId);
      if (!turn || turn.turnId !== turnId) {
        send({ id, error: { code: -32000, message: "No matching turn" } });
        break;
      }
      if (mode === "exit-on-interrupt") process.exit(1);
      if (mode === "reject-interrupt") {
        send({ id, error: { code: -32000, message: "Interrupt refused" } });
        break;
      }
      send({ id, result: {} });
      if (mode !== "finish-after-interrupt") {
        held.delete(threadId);
        turn.finish("interrupted");
      }
      break;
    }
    case "thread/unsubscribe": {
      if (held.has(message.params.threadId)) {
        send({ id, error: { code: -32000, message: "Turn still active" } });
        break;
      }
      const status =
        mode === "notLoaded" || mode === "notSubscribed"
          ? mode
          : "unsubscribed";
      send({ id, result: { status } });
      break;
    }
    default:
      throw new Error(`Unexpected request: ${method}`);
  }
}
