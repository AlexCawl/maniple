import { addAbortListener } from "node:events";

export interface TimeoutOptions {
  readonly timeoutMs?: number;
}

export class TimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(operation: string, timeoutMs: number) {
    super(`${operation} timed out after ${timeoutMs} ms`);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export function validateTimeout(ms: number | undefined) {
  if (
    ms !== undefined &&
    (!Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647)
  ) {
    throw new RangeError("timeoutMs must be an integer from 1 to 2147483647");
  }
}

export function deadline(
  operation: string,
  timeoutMs: number | undefined,
  parent?: AbortSignal,
) {
  parent?.throwIfAborted();
  validateTimeout(timeoutMs);
  if (timeoutMs === undefined) {
    return {
      signal: parent ?? new AbortController().signal,
      [Symbol.dispose]() {},
    };
  }

  const controller = new AbortController();
  const signal = parent
    ? AbortSignal.any([parent, controller.signal])
    : controller.signal;
  const timer = setTimeout(() => {
    controller.abort(new TimeoutError(operation, timeoutMs));
  }, timeoutMs);
  return { signal, [Symbol.dispose]: () => clearTimeout(timer) };
}

export async function withDeadline<T>(
  operation: string,
  timeoutMs: number | undefined,
  parent: AbortSignal | undefined,
  start: (signal: AbortSignal) => Promise<T>,
) {
  using limit = deadline(operation, timeoutMs, parent);
  return await waitForResult(start(limit.signal), limit.signal);
}

// Manual cancellation waits for cleanup. A deadline must also bound unresponsive work.
export function waitForResult<T>(
  work: Promise<T>,
  signal: AbortSignal,
  cancellation: "wait" | "reject" = "wait",
): Promise<T> {
  const stopped = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    if (cancellation === "reject" || signal.reason instanceof TimeoutError)
      stopped.reject(signal.reason);
  });
  return Promise.race([work, stopped.promise]).finally(() =>
    listener[Symbol.dispose](),
  );
}
