import { resolve } from "node:path";
import type { Harness } from "../harness.ts";
import { createCodexClient, type CodexClient } from "./client.ts";
import { startSession } from "./session.ts";

export async function isTrustedProject(cwd: string) {
  // Query the profile without starting a thread or loading the project's MCP servers.
  await using client = createCodexClient(import.meta.dirname);
  await client.ready;
  const { config, layers } = await client.request("config/read", {
    cwd,
    includeLayers: true,
    excludeOrigins: true,
  });
  const user = layers.find(
    ({ name, disabledReason }) =>
      name.type === "user" && name.profile === null && disabledReason == null,
  );
  return (
    user?.config.projects?.[cwd]?.trust_level === "trusted" &&
    config.projects?.[cwd]?.trust_level === "trusted"
  );
}

export function createCodexHarness(
  connect: (cwd: string) => CodexClient = createCodexClient,
): Harness & AsyncDisposable {
  let client: CodexClient | undefined;
  let disposed = false;

  return {
    async createSession({ cwd }) {
      if (disposed) throw new Error("Codex harness is closed");
      const project = resolve(cwd);
      client ??= connect(project);
      if (client.cwd !== project) {
        throw new Error("A Codex harness belongs to a single project");
      }
      await client.ready;
      return startSession(client);
    },
    async [Symbol.asyncDispose]() {
      disposed = true;
      await client?.[Symbol.asyncDispose]();
    },
  };
}
