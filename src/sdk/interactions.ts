import { z } from "zod";
import { requestInput } from "../runtime/elicitation.ts";
import { checkActive, currentInteractions } from "../runtime/scope.ts";
import { waitForResult } from "../runtime/timeout.ts";

const updateSchema = z.object({
  progress: z.number(),
  total: z.number().optional(),
  message: z.string().optional(),
});

export type ProgressUpdate = z.output<typeof updateSchema>;

export interface FormRequest<Schema extends z.ZodObject = z.ZodObject> {
  message: string;
  requestedSchema: Schema;
  url?: never;
}

export interface UrlRequest {
  message: string;
  url: string;
  requestedSchema?: never;
}

export type ElicitationRequest = FormRequest | UrlRequest;
type Refusal = { action: "decline" } | { action: "cancel" };
export type FormAnswer = { action: "accept"; content?: unknown } | Refusal;
export type UrlResult = { action: "accept" } | Refusal;
export type FormResult<Schema extends z.ZodObject> =
  { action: "accept"; content: z.output<Schema> } | Refusal;

export async function progress(update: ProgressUpdate): Promise<void> {
  checkActive();
  const parsed = updateSchema.parse(update);
  const interactions = currentInteractions();
  if (!interactions?.receiver.progress) return;
  const { signal } = interactions;
  signal.throwIfAborted();
  await waitForResult(
    interactions.receiver.progress(parsed, signal),
    signal,
    "reject",
  );
  signal.throwIfAborted();
}

export function elicit(request: UrlRequest): Promise<UrlResult>;
export function elicit<Schema extends z.ZodObject>(
  request: FormRequest<Schema>,
): Promise<FormResult<Schema>>;
export async function elicit(request: ElicitationRequest) {
  checkActive();
  return requestInput(request, currentInteractions());
}
