import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createCodexClient } from "../src/harnesses/codex/client.ts";
import { createCodexHarness } from "../src/harnesses/codex/codex.ts";
import { agent, session, workflow, z } from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

const cwd = resolve(import.meta.dirname, "..");

const check = workflow({
  name: "check_codex_sessions",
  description: "Check project instructions and conversation history",
  input: z.object({ marker: z.string() }),
  async run({ marker }) {
    await using developer = await session();
    const project = await developer.run({
      prompt: [
        `Keep this marker only in this conversation: ${marker}`,
        "Use only the project instructions already in context. Do not use tools.",
        "Return the required language for project content as a single word",
        "and the filename for product direction without any directory or markup.",
      ].join(" "),
      output: z.strictObject({ language: z.string(), visionFile: z.string() }),
    });
    assert.deepEqual(project, { language: "English", visionFile: "VISION.md" });

    const recall =
      "Without using tools, return only the marker from my previous message in this conversation. If no marker was provided, return only NONE.";
    const recalled = await developer.run(recall);
    assert.equal(recalled.trim(), marker, "The session lost its marker");
    const isolated = await agent(recall);
    assert.equal(isolated.trim(), "NONE", "The fresh agent reported a marker");
  },
});

test(
  "local Codex loads project instructions and isolates conversations",
  { timeout: 180_000 },
  async (t) => {
    execFileSync("codex", ["login", "status"], {
      timeout: 10_000,
      stdio: "pipe",
    });

    const threads = new Set<string>();
    await using harness = createCodexHarness((project) => {
      const client = createCodexClient(project);
      const { request } = client;
      client.request = async (method, params) => {
        const reply = await request(method, params);
        if ("thread" in reply) {
          const { thread, instructionSources } = reply;
          assert.ok(
            Array.isArray(instructionSources) &&
              instructionSources.includes(join(cwd, "AGENTS.md")),
            "Codex did not load the project's AGENTS.md",
          );
          assert.ok(!threads.has(thread.id), "Codex reused a thread ID");
          threads.add(thread.id);
        }
        return reply;
      };
      return client;
    });
    // A test timeout can leave the workflow blocked on a server response.
    t.signal.addEventListener(
      "abort",
      () => void harness[Symbol.asyncDispose](),
      { once: true },
    );
    const runtime = createRuntime({ cwd, harness });
    await runtime.run(check, { marker: randomUUID() }, t.signal);
    assert.equal(threads.size, 2);
  },
);
