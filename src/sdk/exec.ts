import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { currentRun, trackOperation } from "../runtime/runtime.ts";

export interface ExecResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export async function exec(
  command: string,
  args: readonly string[] = [],
): Promise<ExecResult> {
  const run = currentRun();
  const signal = run?.signal;
  signal?.throwIfAborted();
  // An object in this position would be treated as spawn options.
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    throw new TypeError("Command arguments must be an array of strings");
  }

  const child = spawn(command, args, {
    cwd: run?.cwd,
    signal,
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Node emits AbortError when it sends SIGTERM, before the child closes.
  const closed = new Promise<void>((resolve, reject) => {
    let failure: Error | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    child.on("error", (error) => {
      failure ??= error;
      if (error.name === "AbortError") {
        killTimer = setTimeout(() => child.kill("SIGKILL"), 1000).unref();
      }
    });
    child.once("close", () => {
      clearTimeout(killTimer);
      if (signal?.aborted) reject(signal.reason);
      else if (failure) reject(failure);
      else resolve();
    });
  });
  const [, stdout, stderr] = await Promise.all([
    trackOperation(closed),
    text(child.stdout),
    text(child.stderr),
  ]);
  signal?.throwIfAborted();
  return { exitCode: child.exitCode, stdout, stderr };
}
