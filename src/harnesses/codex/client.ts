import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";

export interface ThreadOverrides {
  sandbox?: "read-only";
  approvalPolicy?: "never";
}

type Requests = {
  initialize: {
    clientInfo: { name: string; title: string; version: string };
    capabilities: null;
  };
  "config/read": { cwd: string; includeLayers: true; excludeOrigins: true };
  "thread/start": { cwd: string; ephemeral: true } & ThreadOverrides;
  "turn/start": {
    threadId: string;
    input: [{ type: "text"; text: string; text_elements: [] }];
    outputSchema?: z.core.JSONSchema.BaseSchema;
  };
  "turn/interrupt": { threadId: string; turnId: string };
  "thread/unsubscribe": { threadId: string };
};

const projectConfig = z.object({
  projects: z
    .record(z.string(), z.object({ trust_level: z.string().optional() }))
    .optional(),
});

const responses = {
  initialize: z.object({ userAgent: z.string() }),
  "config/read": z.object({
    config: projectConfig,
    layers: z.array(
      z.object({
        name: z.object({
          type: z.string(),
          profile: z.string().nullable().optional(),
        }),
        disabledReason: z.string().nullish(),
        config: projectConfig,
      }),
    ),
  }),
  "thread/start": z.object({
    sandbox: z.object({ type: z.string() }).optional(),
    approvalPolicy: z.unknown().optional(),
    instructionSources: z.array(z.string()).optional(),
    thread: z.object({
      id: z.string().min(1),
      ephemeral: z.literal(true),
      parentThreadId: z.null(),
      forkedFromId: z.null(),
      turns: z.array(z.unknown()).length(0),
    }),
  }),
  "turn/start": z.object({ turn: z.object({ id: z.string().min(1) }) }),
  "turn/interrupt": z.object({}),
  "thread/unsubscribe": z.object({
    status: z.enum(["unsubscribed", "notSubscribed", "notLoaded"]),
  }),
};

const incoming = z.union([
  z.object({
    method: z.string(),
    id: z.union([z.string(), z.number()]).optional(),
    params: z.unknown().optional(),
  }),
  z.object({
    id: z.number(),
    error: z.object({ code: z.number(), message: z.string() }),
  }),
  z.object({ id: z.number(), result: z.unknown() }),
]);

const threadEvent = z.object({ threadId: z.string().min(1) });
const itemCompleted = threadEvent.extend({
  turnId: z.string().min(1),
  item: z.unknown(),
});
const turnCompleted = threadEvent.extend({
  turn: z.looseObject({ id: z.string().min(1) }),
});

export type CodexEvent = z.output<typeof itemCompleted | typeof turnCompleted>;

interface Listener {
  onEvent(event: CodexEvent): void;
  reject(error: Error): void;
}

function serverReply(id: string | number, method: string) {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { id, result: { decision: "decline" } };
    case "item/permissions/requestApproval":
      return { id, result: { permissions: {}, scope: "turn" } };
    default:
      return {
        id,
        error: { code: -32601, message: `Unsupported method: ${method}` },
      };
  }
}

export type CodexCommand = readonly [string, ...string[]];
export type CodexClient = ReturnType<typeof createCodexClient>;

export function createCodexClient(
  cwd: string,
  [executable, ...args]: CodexCommand,
) {
  const env = { ...process.env };
  delete env.CODEX_THREAD_ID;
  delete env.CODEX_SESSION_ID;

  const child = spawn(executable, [...args, "app-server", "--stdio"], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map<number, PromiseWithResolvers<unknown>>();
  const listeners = new Map<string, Listener>();
  let nextId = 0;
  let stopped: Error | undefined;

  function stop(error: Error) {
    if (stopped) return;
    stopped = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    for (const listener of listeners.values()) listener.reject(error);
    listeners.clear();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => child.kill("SIGKILL"), 1000).unref();
      child.once("close", () => clearTimeout(timer));
    }
  }

  const closed = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      stop(new Error(`Codex App Server exited (${signal ?? code})`));
      resolve();
    });
  });
  child.on("error", stop);
  child.stdin.on("error", stop);
  lines.on("error", stop);
  lines.once("close", () => stop(new Error("Codex App Server closed stdout")));

  function send(message: object) {
    if (stopped) throw stopped;
    child.stdin.write(JSON.stringify(message) + "\n");
  }

  function dispatch(
    schema: typeof itemCompleted | typeof turnCompleted,
    params: unknown,
  ) {
    const event = schema.safeParse(params);
    if (event.success) {
      listeners.get(event.data.threadId)?.onEvent(event.data);
    } else {
      // A malformed event with a known destination affects only that thread.
      const { threadId } = threadEvent.parse(params);
      listeners.get(threadId)?.reject(event.error);
    }
  }

  lines.on("line", (line) => {
    if (stopped || !line.trim()) return;
    try {
      const message = incoming.parse(JSON.parse(line));
      if ("method" in message) {
        // Server requests use a separate ID space from our pending requests.
        if (message.id !== undefined) {
          send(serverReply(message.id, message.method));
        } else if (message.method === "item/completed") {
          dispatch(itemCompleted, message.params);
        } else if (message.method === "turn/completed") {
          dispatch(turnCompleted, message.params);
        }
        return;
      }

      const request = pending.get(message.id);
      if (!request) return;
      if ("error" in message) {
        request.reject(
          new Error(
            `Codex RPC ${message.error.code}: ${message.error.message}`,
          ),
        );
      } else {
        request.resolve(message.result);
      }
    } catch (cause) {
      stop(new Error("Invalid Codex App Server message", { cause }));
    }
  });

  function request<M extends keyof Requests>(
    method: M,
    params: Requests[M],
  ): Promise<z.output<(typeof responses)[M]>>;
  async function request(
    method: keyof Requests,
    params: Requests[keyof Requests],
  ) {
    const id = ++nextId;
    const response = Promise.withResolvers<unknown>();
    pending.set(id, response);
    try {
      send({ id, method, params });
      return responses[method].parse(await response.promise);
    } finally {
      pending.delete(id);
    }
  }

  return {
    request,
    get stopped() {
      return stopped !== undefined;
    },
    subscribe(threadId: string, listener: Listener) {
      if (stopped) throw stopped;
      if (listeners.has(threadId)) {
        throw new Error("Session already has an active turn");
      }
      listeners.set(threadId, listener);
      return () => listeners.delete(threadId);
    },
    notify(method: "initialized") {
      send({ method });
    },
    [Symbol.asyncDispose]() {
      stop(new Error("Codex client is closed"));
      return closed;
    },
  };
}
