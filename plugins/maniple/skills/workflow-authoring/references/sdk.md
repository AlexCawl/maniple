# Maniple SDK

Save each example as a separate `.ts` file directly in `.agents/maniple/`
for one project or `~/.agents/maniple/` for all trusted projects. Import
from `"maniple"` to use the running server's SDK, including Zod (`z`).
Use ES modules, erasable TypeScript and explicit `.ts` extensions for local
imports. Put helpers in a subdirectory.

Discovery imports modules on the host at startup and on edits. Keep side
effects inside `run`. Connected MCP clients can read the active entry file
and its optional sibling Markdown. Keep secrets out of both.

## Define a tool

Save this example as `issue-number.ts`. Calling `issue_number` with
`{"key":"BUG-42"}` produces the final MCP result `{"result":42}`.

```ts
import { workflow, z } from "maniple";

export default workflow({
  name: "issue_number",
  description: "Extract the number from an issue key",
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.strictObject({ key: z.string().regex(/^[A-Z]+-\d+$/) }),
  output: z.int().positive(),
  run({ key }) {
    return Number(key.split("-")[1]);
  },
});
```

- Default-export one workflow per entry. Use a unique `name` matching
  `^[A-Za-z0-9._-]{1,128}$` and a nonblank `description`. A project tool
  overrides a user tool with the same name. An optional nonblank `title`
  labels the tool. Boolean `annotations` (`readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint`) describe behavior without granting permissions.
- Use an object `input` representable in JSON Schema. Zod applies defaults
  and transforms before `run`. The handler can be synchronous or asynchronous.
  Return JSON data or throw an error to fail the call.
- An optional Zod `output` validates the result and publishes an MCP
  `outputSchema`. Keep the parsed shape representable in JSON Schema.
  MCP passes objects through and wraps other values in `result`, using
  `null` for a missing return.
- `workflow()` returns a callable `Workflow` with read-only `meta`
  (`WorkflowMetadata`). To compose workflows, import the default export
  and call it inside another handler. For example,
  `await issueNumber({ key: "BUG-42" })` validates both schemas and returns
  the number `42` directly. Without `output`, TypeScript infers the result.

Invoke the tool once. If the client declares MCP Tasks, it receives a
`taskId` and uses `tasks/get` to read status, questions and the final result.
It answers questions with `tasks/update`. Other clients receive the result
directly. Both paths use the same workflow code and require separate
client support for forms and URLs.

## Ask agents for a review

Save this example as `code-review.ts`. Use `resources/list` to find the
published URIs and `resources/read` to inspect them without running the
tool. The declared name `review` gives `maniple://workflows/review/source`
for this file and `maniple://workflows/review/docs` for an optional
`code-review.md` next to it.

Agent calls require an active Maniple run. Codex uses the local profile
and project settings. Prompts go to the configured model. Agents share
project files and may edit them.

```ts
import { agent, session, workflow, z } from "maniple";

const report = z.strictObject({
  summary: z.string(),
  risks: z.array(z.string()),
});

export default workflow({
  name: "review",
  description: "Review a supplied patch for regressions with a second opinion",
  input: z.strictObject({ patch: z.string().min(1) }),
  output: report,
  timeoutMs: 180_000,
  async run({ patch }) {
    await using reviewer = await session({ timeoutMs: 15_000 });
    await reviewer.run(`Review this patch for regressions:\n${patch}`);
    const second = await agent(`Find edge cases in this patch:\n${patch}`);
    return await reviewer.run(
      {
        prompt: `Check this second opinion and report confirmed risks:\n${second}`,
        output: report,
      },
      { timeoutMs: 60_000 },
    );
  },
});
```

`agent()` starts a fresh conversation and closes it after one turn.
`session()` returns a `Session` that remembers its own turns. Await each
`run()` before starting the next. Use `await using` or `await reviewer.close()`
to close it. Maniple closes remaining sessions when the run ends.

Both `agent` and `reviewer.run` have type `AgentCall`. A string prompt returns
the final text. With `{ prompt, output }`, the SDK sends the schema's input
shape to Codex, parses the reply as JSON and validates it with Zod.
Malformed or invalid replies reject the call.

## Ask the caller and run a command

This example needs a Git repository and a client that supports MCP forms.

```ts
import { elicit, exec, progress, workflow, z } from "maniple";

export default workflow({
  name: "changed_files",
  description: "List staged or unstaged changes to tracked files",
  input: z.object({}),
  async run() {
    const answer = await elicit({
      message: "Which changes should I list?",
      requestedSchema: z.object({ changes: z.enum(["staged", "unstaged"]) }),
    });
    if (answer.action !== "accept") return { skipped: answer.action };

    await progress({ progress: 1, total: 2, message: "Reading changes" });
    const args = ["diff", "--name-only"];
    if (answer.content.changes === "staged") args.push("--cached");
    const { exitCode, stdout, stderr } = await exec("git", args, {
      timeoutMs: 10_000,
    });
    if (exitCode !== 0) throw new Error(stderr || "git diff failed");
    await progress({ progress: 2, total: 2, message: "Done" });
    return { files: stdout };
  },
});
```

- `elicit({ message, requestedSchema })` takes a Zod object that fits an MCP
  form. Use `z.object({})` for confirmation. Only `"accept"` includes validated
  `content`. Handle `"decline"` and `"cancel"` before using it.
- `elicit({ message, url })` returns only `action`. Acceptance permits the
  client to open the URL. Verify any external result separately. Use HTTPS
  or loopback HTTP and omit credentials. Unsupported elicitation modes and
  invalid answers reject the call.
- `progress({ progress, total?, message? })` accepts finite numbers. Increase
  `progress` for each update. Direct calls send notifications only with a
  client progress token. Tasks expose the latest update as `statusMessage`
  with or without a token.
- `exec(command, args?, options?)` starts a program in the project directory
  with host permissions. Pass arguments as separate strings. It returns an
  `ExecResult` with UTF-8 `stdout`, `stderr` and `exitCode`. Nonzero exits are
  results. A signal gives `null` and a launch error rejects the call.

## Bound the work

Set `timeoutMs` to an integer from 1 to 2,147,483,647 milliseconds. Omit
it to add no limit. A workflow deadline covers validation, nested calls
and input waits. The top-level deadline also covers automatic cleanup.
A nested workflow can set a shorter deadline for its own work.
Client timeouts apply independently. Polling and answering questions
leave the workflow deadline unchanged.

Pass `{ timeoutMs }` (`TimeoutOptions`) to `session` for opening, as the
second argument to `agent` or `session.run` for one call, or as the third
argument to `exec` for one command. Expiry rejects with `TimeoutError`,
which exposes `timeoutMs`. Catch a step timeout only if the workflow can
recover within its remaining time. Cancellation interrupts SDK work with
`AbortError`. Existing file changes remain in place.

Cancel a direct request or use `tasks/cancel` for a task. Stopping a poll
leaves the task running. Dismissing a question returns `{ action: "cancel" }`
to the workflow. Closing the stdio connection stops all its runs and
clears the task results held in memory.
