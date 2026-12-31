import { z } from "zod";
import type { HarnessSession } from "../harness.ts";
import type { CodexClient } from "./client.ts";
import { startTurn, type CodexTurn } from "./turn.ts";

const freshThread = z.object({
  ephemeral: z.literal(true),
  parentThreadId: z.null(),
  forkedFromId: z.null(),
  turns: z.array(z.unknown()).length(0),
});

export async function startSession(
  client: CodexClient,
): Promise<HarnessSession> {
  const { thread } = await client.request("thread/start", {
    cwd: client.cwd,
    ephemeral: true,
  });
  const threadId = thread.id;
  let active: CodexTurn | undefined;
  let closing: Promise<void> | undefined;

  async function unsubscribe() {
    if (client.stopped) return;
    await client.request("thread/unsubscribe", { threadId });
  }

  const parsed = freshThread.safeParse(thread);
  if (!parsed.success) {
    await unsubscribe().catch(() => {});
    throw parsed.error;
  }

  return {
    async run(prompt, output) {
      if (closing) throw new Error("Session is closed");
      if (active) throw new Error("Session already has an active turn");
      active = startTurn(client, threadId, prompt, output);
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
