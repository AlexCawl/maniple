import { z } from "zod";
import type { HarnessSession } from "../harness.ts";
import type { CodexClient } from "./client.ts";
import { startTurn } from "./turn.ts";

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
    startTurn: (prompt, schema, approval) =>
      startTurn(client, threadId, prompt, schema, approval),
    close: unsubscribe,
  };
}
