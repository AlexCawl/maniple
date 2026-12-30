import type { HarnessSession } from "../harness.ts";
import type { CodexClient, ThreadOverrides } from "./client.ts";
import { startTurn, type CodexTurn } from "./turn.ts";

export interface SessionOptions extends ThreadOverrides {
  onThreadStart?(info: {
    id: string;
    instructionSources: readonly string[];
  }): void;
}

export async function startSession(
  client: CodexClient,
  cwd: string,
  { sandbox, approvalPolicy, onThreadStart }: SessionOptions,
): Promise<HarnessSession> {
  const response = await client.request("thread/start", {
    cwd,
    ephemeral: true,
    sandbox,
    approvalPolicy,
  });
  const { thread } = response;
  let active: CodexTurn | undefined;
  let closing: Promise<void> | undefined;

  async function unsubscribe() {
    if (client.stopped) return;
    await client.request("thread/unsubscribe", { threadId: thread.id });
  }

  try {
    if (sandbox === "read-only" && response.sandbox?.type !== "readOnly") {
      throw new Error("Codex did not confirm a read-only sandbox");
    }
    if (approvalPolicy && response.approvalPolicy !== approvalPolicy) {
      throw new Error("Codex did not confirm the requested approval policy");
    }
    onThreadStart?.({
      id: thread.id,
      instructionSources: response.instructionSources ?? [],
    });
  } catch (error) {
    await unsubscribe();
    throw error;
  }

  return {
    async run(prompt, output) {
      if (closing) throw new Error("Session is closed");
      if (active) throw new Error("Session already has an active turn");
      active = startTurn(client, thread.id, prompt, output);
      try {
        return await active.result;
      } finally {
        active = undefined;
      }
    },
    interrupt() {
      return active?.interrupt() ?? Promise.resolve();
    },
    close() {
      return (closing ??= active
        ? active.result.then(unsubscribe, unsubscribe)
        : unsubscribe());
    },
  };
}
