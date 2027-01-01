export interface Harness {
  createSession(options: { cwd: string }): Promise<HarnessSession>;
}

export interface HarnessSession {
  startTurn(
    prompt: string,
    outputSchema?: object,
    approval?: CommandApproval,
  ): HarnessTurn;
  close(): Promise<void>;
}

export interface CommandApproval {
  readonly signal: AbortSignal;
  confirm(message: string, signal: AbortSignal): Promise<boolean>;
}

export interface HarnessTurn {
  readonly result: Promise<string>;
  interrupt(): Promise<void>;
}
