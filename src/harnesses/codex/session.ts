import { z } from "zod";
import type { HarnessSession } from "../harness.ts";
import type { CodexClient } from "./client.ts";
import { startTurn, type CodexTurn } from "./turn.ts";

const freshSession = z.object({
  thread: z.object({
    ephemeral: z.literal(true),
    parentThreadId: z.null(),
    forkedFromId: z.null(),
    turns: z.array(z.unknown()).length(0),
  }),
  instructionSources: z.array(z.string()).default([]),
});

export interface SessionOptions {
  onThreadStart?(info: {
    id: string;
    instructionSources: readonly string[];
  }): void;
}

export async function startSession(
  client: CodexClient,
  { onThreadStart }: SessionOptions,
): Promise<HarnessSession> {
  const response = await client.request("thread/start", {
    cwd: client.cwd,
    ephemeral: true,
  });
  const threadId = response.thread.id;
  let active: CodexTurn | undefined;
  let closing: Promise<void> | undefined;

  async function unsubscribe() {
    if (client.stopped) return;
    await client.request("thread/unsubscribe", { threadId });
  }

  try {
    const { instructionSources } = freshSession.parse(response);
    onThreadStart?.({ id: threadId, instructionSources });
  } catch (error) {
    await unsubscribe();
    throw error;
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
