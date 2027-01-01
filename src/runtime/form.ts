import { z } from "zod";
import type { FormRequest, FormResult } from "../sdk/interactions.ts";
import type { InteractionContext } from "./scope.ts";
import { waitForResult } from "./timeout.ts";

export async function requestForm<Schema extends z.ZodObject>(
  request: FormRequest<Schema>,
  interactions: InteractionContext | undefined,
): Promise<FormResult<Schema>> {
  if (!interactions?.receiver.elicit)
    throw new Error("Form elicitation is unavailable");
  const { signal, forms } = interactions;
  signal.throwIfAborted();
  const { requestedSchema } = request;
  if (
    !(requestedSchema instanceof z.ZodObject) ||
    typeof request.message !== "string"
  ) {
    throw new TypeError("Expected a message and a Zod object form schema");
  }
  const turn = forms.next;
  const release = Promise.withResolvers<void>();
  forms.next = turn.then(() => release.promise);
  try {
    await waitForResult(turn, signal, "reject");
    signal.throwIfAborted();
    const answer = await waitForResult(
      interactions.receiver.elicit(request, signal),
      signal,
      "reject",
    );
    signal.throwIfAborted();
    if (answer.action === "decline" || answer.action === "cancel") {
      return { action: answer.action };
    }
    if (answer.action !== "accept") throw new Error("Invalid form answer");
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
    return { action: "accept", content: parsed };
  } finally {
    // Let failed validation reach the workflow before presenting another form.
    setImmediate(release.resolve);
  }
}
