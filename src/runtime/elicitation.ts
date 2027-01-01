import { z } from "zod";
import type { ElicitationRequest } from "../sdk/interactions.ts";
import type { InteractionContext } from "./scope.ts";
import { waitForResult } from "./timeout.ts";
import { isSafeUrl } from "./url.ts";

export async function requestInput(
  request: ElicitationRequest,
  interactions: InteractionContext | undefined,
) {
  if (!interactions?.receiver.elicit)
    throw new Error("Elicitation is unavailable");
  const { signal, questions } = interactions;
  signal.throwIfAborted();
  const { message, requestedSchema, url } = request;
  if (typeof message !== "string")
    throw new TypeError("Expected an elicitation message");
  if ("url" in request) {
    if ("requestedSchema" in request)
      throw new TypeError("Specify either url or requestedSchema");
    if (!isSafeUrl(url))
      throw new TypeError(
        "Expected an HTTPS or loopback HTTP URL without credentials",
      );
  } else if (!(requestedSchema instanceof z.ZodObject)) {
    throw new TypeError("Expected a Zod object form schema");
  }
  const turn = questions.next;
  const release = Promise.withResolvers<void>();
  questions.next = turn.then(() => release.promise);
  try {
    await waitForResult(turn, signal, "reject");
    signal.throwIfAborted();
    const answer = await waitForResult(
      interactions.receiver.elicit(
        url === undefined ? { message, requestedSchema } : { message, url },
        signal,
      ),
      signal,
      "reject",
    );
    signal.throwIfAborted();
    if (answer.action === "decline" || answer.action === "cancel") {
      return { action: answer.action };
    }
    if (answer.action !== "accept")
      throw new Error("Invalid elicitation answer");
    if (!requestedSchema) return { action: answer.action };
    let content = answer.content;
    if (Object.keys(requestedSchema.shape).length === 0) {
      if (content === undefined) content = {};
      else if (
        content &&
        typeof content === "object" &&
        Object.keys(content).length
      ) {
        throw new Error("Unexpected content in confirmation");
      }
    }
    const parsed = await waitForResult(
      requestedSchema.parseAsync(content),
      signal,
      "reject",
    );
    signal.throwIfAborted();
    return { action: answer.action, content: parsed };
  } finally {
    // Let failed validation reach the workflow before presenting another question.
    setImmediate(release.resolve);
  }
}
