import { z } from "zod";
import type { CodexClient, CodexEvent } from "./client.ts";

const agentMessage = z.object({
  type: z.literal("agentMessage"),
  text: z.string(),
  phase: z.string().nullish(),
});

const outcome = z.object({
  status: z.enum(["completed", "failed", "interrupted"]),
  error: z.object({ message: z.string() }).nullish(),
});

export interface CodexTurn {
  readonly result: Promise<string>;
  interrupt(): Promise<void>;
}

export function startTurn(
  client: CodexClient,
  threadId: string,
  prompt: string,
  output?: z.ZodType,
): CodexTurn {
  const outputSchema = output
    ? z.toJSONSchema(output, { io: "input" })
    : undefined;
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const early: CodexEvent[] = [];
  let turnId: string | undefined;
  let interrupting: Promise<void> | undefined;
  let finished = false;
  let finalAnswer: string | undefined;
  let unphased: string | undefined;

  function onEvent(event: CodexEvent) {
    if (!turnId) {
      early.push(event);
      return;
    }

    if ("item" in event) {
      if (event.turnId !== turnId) return;
      const message = agentMessage.safeParse(event.item);
      if (!message.success) return;
      const { phase, text } = message.data;
      if (phase === "final_answer") finalAnswer = text;
      if (phase == null) unphased = text;
      return;
    }

    if (event.turn.id !== turnId) return;
    const result = outcome.safeParse(event.turn);
    if (!result.success) return reject(result.error);
    const { status, error } = result.data;
    if (status === "failed") {
      return reject(new Error(error?.message ?? "Codex turn failed"));
    }
    if (status === "interrupted") {
      const message = error?.message ?? "Codex turn interrupted";
      return reject(new DOMException(message, "AbortError"));
    }

    const reply = finalAnswer ?? unphased;
    if (reply === undefined) {
      return reject(new Error("Codex turn completed without a final reply"));
    }
    resolve(reply);
  }

  // Notifications can arrive before the turn/start response supplies the ID.
  const unsubscribe = client.subscribe(threadId, { onEvent, reject });
  const started = client
    .request("turn/start", {
      threadId,
      input: [{ type: "text", text: prompt, text_elements: [] }],
      outputSchema,
    })
    .then(({ turn }) => {
      turnId = turn.id;
      for (const event of early) onEvent(event);
      early.length = 0;
      return turn.id;
    });
  started.catch(reject);

  async function sendInterrupt() {
    const id = await started;
    // Replaying early events may have already completed this turn.
    if (finished) return;
    await client.request("turn/interrupt", { threadId, turnId: id });
  }

  return {
    result: promise.finally(() => {
      finished = true;
      unsubscribe();
    }),
    interrupt() {
      return (interrupting ??= sendInterrupt());
    },
  };
}
