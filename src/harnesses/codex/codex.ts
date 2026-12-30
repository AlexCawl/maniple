import { resolve } from "node:path";
import type { Harness } from "../harness.ts";
import { createCodexClient, type CodexCommand } from "./client.ts";
import { startSession, type SessionOptions } from "./session.ts";

function startServer(cwd: string, command: CodexCommand) {
  const client = createCodexClient(cwd, command);
  const ready = client
    .request("initialize", {
      clientInfo: { name: "maniple", title: "Maniple", version: "0.1.0" },
      capabilities: null,
    })
    .then(() => client.notify("initialized"))
    .catch(async (error) => {
      await client[Symbol.asyncDispose]();
      throw error;
    });
  return { cwd, client, ready };
}

export function createCodexHarness({
  command = ["codex"],
  ...options
}: SessionOptions & { command?: CodexCommand } = {}): Harness &
  AsyncDisposable {
  let server: ReturnType<typeof startServer> | undefined;
  let disposed = false;

  return {
    async createSession({ cwd }) {
      if (disposed) throw new Error("Codex harness is closed");
      const project = resolve(cwd);
      server ??= startServer(project, command);
      if (server.cwd !== project) {
        throw new Error("A Codex harness belongs to a single project");
      }
      await server.ready;
      return startSession(server.client, project, options);
    },
    async [Symbol.asyncDispose]() {
      disposed = true;
      await server?.client[Symbol.asyncDispose]();
    },
  };
}
