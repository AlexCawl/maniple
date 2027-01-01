import { z } from "zod";
import type { CommandApproval, HarnessTurn } from "../harness.ts";
import type { CodexClient, CodexEvent } from "./client.ts";

const completedItem = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agentMessage"),
    text: z.string(),
    phase: z.string().nullish(),
  }),
  z.object({ type: z.literal("commandExecution"), id: z.string().min(1) }),
]);

const outcome = z.object({
  status: z.enum(["completed", "failed", "interrupted"]),
  error: z.object({ message: z.string() }).nullish(),
});

export function startTurn(
  client: CodexClient,
  threadId: string,
  prompt: string,
  outputSchema?: object,
  approval?: CommandApproval,
): HarnessTurn {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const questions = new AbortController();
  const commands = new Map<string, AbortController | null>();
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
      const item = completedItem.safeParse(event.item);
      if (!item.success) return;
      if (item.data.type === "commandExecution") {
        commands.get(item.data.id)?.abort();
        commands.set(item.data.id, null);
        return;
      }
      const { phase, text } = item.data;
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
  const unsubscribe = client.subscribe(threadId, {
    onEvent,
    reject,
    async commandApproval(id, itemId) {
      if (!approval || (await started) !== id) return;
      const item = commands.get(itemId);
      if (item === null) return;
      const command = item ?? new AbortController();
      commands.set(itemId, command);
      return {
        ...approval,
        signal: AbortSignal.any([
          approval.signal,
          questions.signal,
          command.signal,
        ]),
      };
    },
  });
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
      questions.abort();
      unsubscribe();
    }),
    interrupt() {
      questions.abort();
      return (interrupting ??= sendInterrupt());
    },
  };
}
