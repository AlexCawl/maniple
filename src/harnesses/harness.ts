import type { z } from "zod";

export interface Harness {
  createSession(options: { cwd: string }): Promise<HarnessSession>;
}

export interface HarnessSession {
  run(prompt: string, output?: z.ZodType): Promise<string>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}
