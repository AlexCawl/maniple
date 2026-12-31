export interface Harness {
  createSession(options: { cwd: string }): Promise<HarnessSession>;
}

export interface HarnessSession {
  startTurn(prompt: string, outputSchema?: object): HarnessTurn;
  close(): Promise<void>;
}

export interface HarnessTurn {
  readonly result: Promise<string>;
  interrupt(): Promise<void>;
}
