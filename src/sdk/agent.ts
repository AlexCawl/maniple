/// <reference lib="esnext.disposable" preserve="true" />

import { z } from "zod";
import { openSession, runAgent, type TurnRequest } from "../runtime/session.ts";
import type { TimeoutOptions } from "../runtime/timeout.ts";

interface StructuredPrompt<Schema extends z.ZodType = z.ZodType> {
  prompt: string;
  output: Schema;
}

export type AgentCall = typeof agent;

export interface Session extends AsyncDisposable {
  readonly run: AgentCall;
  close(): Promise<void>;
}

function prepare(request: string | StructuredPrompt): TurnRequest {
  if (typeof request === "string") return request;
  const { prompt, output } = request;
  return {
    prompt,
    outputSchema: z.toJSONSchema(output, { io: "input" }),
    parse: (text) => output.parseAsync(JSON.parse(text)),
  };
}

export function agent(
  prompt: string,
  options?: TimeoutOptions,
): Promise<string>;
export function agent<S extends z.ZodType>(
  request: StructuredPrompt<S>,
  options?: TimeoutOptions,
): Promise<z.output<S>>;
export async function agent(
  request: string | StructuredPrompt,
  options: TimeoutOptions = {},
) {
  return runAgent(prepare(request), options);
}

export async function session(options: TimeoutOptions = {}): Promise<Session> {
  const worker = await openSession(options);

  function run(prompt: string, options?: TimeoutOptions): Promise<string>;
  function run<S extends z.ZodType>(
    request: StructuredPrompt<S>,
    options?: TimeoutOptions,
  ): Promise<z.output<S>>;
  async function run(
    request: string | StructuredPrompt,
    options?: TimeoutOptions,
  ) {
    return worker.run(prepare(request), options);
  }

  return { run, close: worker.close, [Symbol.asyncDispose]: worker.close };
}
