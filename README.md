# Maniple

Maniple runs local TypeScript workflows as MCP tools. A workflow can call
Codex, start commands and compose other workflows. The caller gets a run ID
immediately and can keep working while the workflow runs.
See [VISION.md](VISION.md) for the project goals.

## Install the Codex plugin

Use Node.js 24.12.0 or later, npm and a Codex CLI with local plugin
support. From the Maniple checkout, build the SDK and register the
[local marketplace](.agents/plugins/marketplace.json).

```sh
npm ci
npm run build
codex plugin marketplace add "$PWD"
codex plugin add maniple@maniple-local
```

The [workflow-authoring skill](plugins/maniple/skills/workflow-authoring/SKILL.md)
is available in new Codex sessions. Installation leaves the MCP server
disabled. You can use the skill with an existing manual server registration.

### Enable tools in one project

Start at the root of a trusted ESM project. Link the built checkout so the
server and workflows share the same SDK. Replace the path below.

```sh
npm install --save-dev --install-links=false /absolute/path/to/maniple
```

Review the workflows and their dependencies first. Discovery executes
module code on the host. The plugin uses `--codex-read-only` for Codex
threads. Workflow code and `exec()` still have host permissions.

Add this section to the project's `.codex/config.toml` if you have no
manual `[mcp_servers.maniple]` entry. Keep it out of your global config.

```toml
[plugins."maniple@maniple-local".mcp_servers.maniple]
enabled = true
```

Run `codex mcp get maniple --json` at the project root and check for
`"enabled": true`. Open Codex there so it can find `node_modules/maniple`
and `.agents/workflows/`. Try this request.

> Use the Maniple workflow-authoring skill to create an issue_key workflow
> that returns BUG-42 for issue number 42.

Restart the MCP server or open a fresh Codex session after editing workflows.
Set the project override to `false` and restart to disable the server.
For a different working directory or SDK layout, use the
[manual setup](#connect-codex-manually).

## Try the example

Use Node.js 24.12.0 or later, npm and a signed-in Codex CLI on `PATH`.
Review the [example workflow](examples/.agents/workflows/extract-issues.ts)
before running it. The example uses one real model turn on your local
Codex profile and counts toward its usage limits.

From the Maniple checkout, run the following commands. If the login check
fails, sign in with `codex login`.

```sh
npm ci
codex login status
npm run test:mcp:codex
```

The test builds Maniple and starts a stdio MCP server in `examples/`.
It calls `extract_issues` with the text `Fix bug-42 after API-7. See BUG-42 for details.`
The workflow asks Codex for issue keys and checks the reply with Zod.
The client polls `maniple_get_run` with the returned ID and verifies the
same result twice. The test times out after 180 seconds.

```json
{ "status": "completed", "result": { "keys": ["BUG-42", "API-7"] } }
```

### Connect Codex manually

After building Maniple, add the following entry to the trusted project's
`.codex/config.toml`. Replace both absolute paths. The working directory
selects the project whose workflows the server loads.

```toml
[mcp_servers.maniple]
command = "node"
args = ["/absolute/path/to/maniple/dist/mcp/stdio.js", "--codex-read-only"]
cwd = "/absolute/path/to/maniple/examples"
```

Run `codex mcp get maniple --json` in the trusted project to check the
entry. Start a new Codex session and try this request.

> Call extract_issues with "Fix bug-42 after API-7. See BUG-42 for details."
> Use maniple_get_run with the returned runId until the run finishes.

### Use your own project with manual setup

Build Maniple in its checkout with `npm ci` and `npm run build`. In your
project, link that checkout so the workflow and server use the same SDK.

```sh
npm install --save-dev --install-links=false /absolute/path/to/maniple
```

Set `cwd` in the MCP entry to your project's absolute path. Put the example
or your own workflow in `.agents/workflows/` under that directory. Use
TypeScript that Node.js can run directly and an ESM package
(`"type": "module"` in `package.json`). Rebuild after changing Maniple and
restart the server after changing a workflow.

### What runs on your machine

Only start the server in a trusted project. Discovery imports workflow
modules and their dependencies before listing tools. Top-level code,
workflow bodies and `exec()` run with the server process's host permissions.
Review them before connecting a client.

`--codex-read-only` requests a read-only sandbox and approval policy
`never` for every Codex thread. Maniple checks both settings before
sending a prompt. This flag only applies to Codex threads. Without it,
the adapter uses the local Codex profile's defaults. Workflow prompts
and data passed to an agent go to the configured model.

## Workflows

After building the package, try this example in a `.ts` file in the repository.

```ts
import { workflow, z } from "maniple";

const issueKey = workflow({
  name: "issue_key",
  description: "Build an issue key",
  input: z.object({
    project: z.string().default("BUG"),
    number: z.number().int().positive(),
  }),
  run({ project, number }) {
    return `${project}-${number}`;
  },
});

const issueTitle = workflow({
  name: "issue_title",
  description: "Prefix a title with its issue key",
  input: z.object({ number: z.number(), title: z.string() }),
  async run({ number, title }) {
    const key = await issueKey({ number });
    return `[${key}] ${title}`;
  },
});

await issueTitle({ number: 42, title: "Fix login" }); // "[BUG-42] Fix login"
```

Each call returns a promise. Zod applies defaults and transforms before
`run` starts. Invalid input rejects the call with a `ZodError`, including
when a nested workflow has stricter validation. The callable exposes its
name, description, and input schema through the read-only `meta` property.

## Timeouts

Set `timeoutMs` on a workflow definition to limit each invocation. The
timer starts before input validation and covers automatic session cleanup
for the top-level run. Nested workflows inherit the deadline and can set
a shorter one. Omitting `timeoutMs` adds no limit.
Values must be integers from 1 to 2,147,483,647 milliseconds.

An expired call rejects with `TimeoutError` from `maniple`. The error
includes the operation and its duration in milliseconds. An unhandled
timeout produces a `failed` MCP run. Manual cancellation stays distinct.

The timer can stop waiting for a promise and prevent further SDK work.
Synchronous JavaScript can delay timers. Existing side effects and
unmanaged operations can outlive the deadline.

## Agent calls

Agent calls require an active Maniple run with a harness adapter. The internal
Codex adapter runs turns on ephemeral App Server threads. It uses the local
profile and declines requests for extra permissions, command execution approval,
and file change approval.

```ts
import { agent, session, workflow, z } from "maniple";

export default workflow({
  name: "fix",
  description: "Fix an issue and request an independent review",
  input: z.object({ issue: z.string() }),
  timeoutMs: 300_000,
  async run({ issue }) {
    await using developer = await session({ timeoutMs: 15_000 });
    await developer.run(`Fix this issue: ${issue}`, { timeoutMs: 120_000 });

    const review = await agent(
      {
        prompt: `Review the changes against this issue: ${issue}`,
        output: z.object({ approved: z.boolean(), feedback: z.string() }),
      },
      { timeoutMs: 60_000 },
    );

    if (!review.approved) {
      await developer.run(review.feedback);
    }
    return await developer.run("Summarize your changes");
  },
});
```

`agent()` opens a fresh conversation for one turn and closes it even on
failure. `session()` keeps the conversation across sequential `run()` calls.
Use separate sessions for parallel work. Both calls accept a string for a
text reply or `{ prompt, output }` for a JSON reply validated by Zod.
The Codex adapter sends the schema's input shape as JSON Schema. The SDK
applies Zod validation and transforms to the final reply after the turn succeeds.

The timeout on `session()` covers opening the session. Pass a second
argument to `session.run()` to limit an individual turn. A one-shot
`agent()` timeout includes session startup and output validation. For
both text and structured prompts, use the same second argument.

Expiry requests interruption of the active turn. If the harness takes
longer to respond, the caller receives `TimeoutError` and cleanup continues
in the background. The session stays busy until that turn settles.

`await using` closes a session on scope exit. You can also call
`await developer.close()` explicitly. Closing is idempotent, rejects new
turns immediately, and waits for the current turn to finish. The runtime
closes remaining sessions when the run ends.

## MCP workflows

Put each published workflow in a separate `.ts` file directly under
`.agents/workflows/`. Use the default export, as in the `fix` example above.
The project must be able to import `maniple`. Use a unique name of 1–128
ASCII letters, digits, dots, underscores or hyphens and a nonempty description.
The input must convert to JSON Schema with an object at the root. This
restriction applies only to workflows published over MCP.

`tools/list` returns workflows in filename order with their declared names,
descriptions and input schemas, followed by the built-in tools
`maniple_get_run` and `maniple_cancel_run`. Both names are reserved. A missing
or empty directory leaves only these two tools. Discovery skips subdirectories,
symbolic link entries and `.d.ts` files. The workflow directory must resolve
inside the project. Invalid exports, duplicate or reserved names, import
failures and unsupported schemas stop startup. Restart to pick up changes.

The server routes console logs to stderr. Reserve stdout for MCP messages.

### Background runs

Calling a workflow tool returns `{ runId }` immediately. Call
`maniple_get_run` with that ID on the same server to check progress.
Use `maniple_cancel_run` with the same `{ runId }` to request cancellation.
All tools return structured content and matching JSON text.

| Response                          | Meaning                                                |
| --------------------------------- | ------------------------------------------------------ |
| `{ status: "running" }`           | The run is pending. Check again later.                 |
| `{ status: "cancelling" }`        | Cancellation was requested. Cleanup is pending.        |
| `{ status: "cancelled" }`         | The run stopped and cleanup finished.                  |
| `{ status: "completed", result }` | The run finished. A missing return value becomes null. |
| `{ status: "failed", error }`     | The run failed. The error contains the message.        |

Validation happens after acknowledgement. Invalid workflow input, an
uncaught exception or a non-JSON result fails that run. An invalid or
unknown ID fails the lookup or cancellation request.

Run IDs belong to one server process. Keep the same process open for
follow-up calls. Repeated lookups return the same final state. A restart
discards all IDs and results, including those from completed runs.

### Cancellation

`maniple_cancel_run` immediately returns `cancelling` for an active run.
Poll `maniple_get_run` until it returns `cancelled`. Repeating a cancellation
returns the current state and preserves any final result or error.

Cancellation interrupts active commands and agent turns in the selected
run, including nested workflows. Starting another command, session, agent
turn or nested workflow rejects with `AbortError`.
Maniple waits for the workflow to settle, child processes to close and
sessions to finish cleanup. A late reply cannot resume a cancelled run.

Cancellation is cooperative. Synchronous code blocks the server's event
loop. Unrelated I/O or a turn that ignores interruption can keep a run in
`cancelling`. Cancellation leaves existing file changes in place.

## Local commands

`exec(command, args?, options?)` starts a program directly. Pass arguments as separate
strings, including paths with spaces. The working directory is the current
run's project directory, or `process.cwd()` outside a run.

```ts
import { exec } from "maniple";

const { exitCode, stdout, stderr } = await exec("git", ["status", "--short"]);
if (exitCode === 0) {
  console.log(stdout);
} else {
  console.error(stderr);
}
```

Use `exec("npm", ["test"], { timeoutMs: 60_000 })` to limit a single
command. Pass `[]` for a command without arguments. On expiry, `exec`
stops the direct child and rejects with `TimeoutError` after it closes.
Termination can take longer than the configured duration.

`exec` captures stdout and stderr separately as UTF-8 strings. A nonzero
exit code is a normal result. If a signal terminates the process, `exitCode`
is `null`. Launch errors reject the promise. Cancellation sends `SIGTERM`
to the direct child and escalates to `SIGKILL` after one second if needed.
The call rejects with `AbortError` once the child closes.

## Development

Use Node.js 24.12.0 or later and npm. Run these commands from the repository root.

```sh
npm ci
npm run check
npm run build
```

`npm run check` runs the following commands without writing build artifacts.

| Command                | Purpose                                                                      |
| ---------------------- | ---------------------------------------------------------------------------- |
| `npm run typecheck`    | Check sources, tests, examples and the skill starter with strict TypeScript. |
| `npm run lint`         | Run ESLint.                                                                  |
| `npm run format:check` | Check formatting with Prettier.                                              |
| `npm test`             | Run `tests/**/*.test.ts` with the Node.js test runner.                       |

Use `npm run format` to apply Prettier. Default tests run directly from
TypeScript without a build or a Codex login. Codex integrations are opt-in.
Use explicit `.ts` extensions for relative source imports. The build
emits ESM JavaScript and type declarations in
`dist/` and excludes tests.

Run `node --test tests/mcp.test.ts` to verify discovery, concurrent runs,
cancellation and error reporting with an MCP client over stdio.

Run `node --test tests/codex.test.ts` to check Codex startup, turn handling,
interruption, and cleanup.
These tests launch a local Node.js fixture over stdio. They need no Codex
installation, account, or model access.

### Local plugin test

Run `npm run test:plugin` with the Codex CLI on `PATH`. It builds Maniple,
installs the local plugin in a temporary Codex profile and checks project
activation. It copies the installed skill's [starter](plugins/maniple/skills/workflow-authoring/assets/issue-key.ts)
into a temporary project and calls it through Codex App Server. No login
or model turn is needed.

### Local Codex session test

Install Codex CLI on `PATH` and sign in with `codex login`. From the Maniple
checkout, run the following commands.

```sh
codex login status
npm run test:codex
```

This opt-in test uses three real model turns on your local Codex profile
and counts toward its usage limits. It times out after 180 seconds.
`npm test` and `npm run check` exclude it.

The test starts two ephemeral threads in the repository root. Before sending
a prompt on either thread, it checks that Codex loaded the root `AGENTS.md`
and confirmed a read-only sandbox with approval policy `never`. These settings
apply only to the test threads. The prompts request no tool use.

The first turn returns the project language and vision filename as structured
data. The second must recall a random marker from the first. A fresh `agent()`
receives the same recall prompt and must return `NONE`. This checks conversation
history only. Both threads share the project files and local profile.

## Modules

- `src/sdk/` defines the workflow API exported through `src/index.ts`.
- `src/runtime/` tracks background runs and opens sessions through an injected harness.
- `src/harnesses/` defines the adapter and session contracts and contains the Codex adapter.
- `src/mcp/` serves trusted workflows and run management tools over stdio.
