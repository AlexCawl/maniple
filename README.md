# Maniple

Maniple runs local TypeScript workflows as MCP tools. A workflow can call
Codex, start commands and compose other workflows. Each workflow has one
tool. Clients that support [MCP Tasks](#results-and-errors) can track the
run by ID. Other clients receive the result directly.
See [VISION.md](VISION.md) for the project goals.

## Install the Codex plugin

Use Node.js 24.12.0 or later, Git with SHA-256 support, npm and Codex CLI
on `PATH`. The release tests use Codex CLI 0.180.0 and npm 11.21.3 on
macOS. To install the [latest stable release](https://github.com/AlexCawl/maniple/releases/latest),
run these commands once per Codex profile.

```sh
codex plugin marketplace add AlexCawl/maniple
codex plugin add maniple@maniple
```

The first command registers the marketplace. The second selects GitHub
Latest at installation time, excluding drafts and prereleases. Publishing
a new version leaves existing installations unchanged. If Maniple is
already installed, see [Update the Codex plugin](#update-the-codex-plugin).

To pin a specific version, use the following commands instead. Replace
`v0.2.0` with any [published release tag](https://github.com/AlexCawl/maniple/releases),
including a prerelease.

```sh
codex plugin marketplace add AlexCawl/maniple --ref v0.2.0
codex plugin add maniple@maniple
```

Both paths use npm to fetch metadata and the verified package directly
from GitHub Releases. Codex installs the server, SDK, dependencies, type checker and
[workflow-authoring skill](plugins/maniple/skills/workflow-authoring/SKILL.md).
You need no registry account or project setup. The starter can run offline
after installation. Agent calls still need access to the configured model.
For an unreleased checkout, use the [local marketplace](#package-the-codex-plugin).

**Review workflow imports before trusting a project.** Discovery executes
module code on the host. Plugin agents use the local Codex profile and project
settings. They may edit files even when the calling chat is read-only.
Workflow code and `exec()` retain host permissions. Connected MCP clients
can [read the source and documentation](#inspect-workflows-over-mcp) of
visible project and user workflows. Keep secrets out of both files.

Open Codex at a project root explicitly trusted in your Codex profile.
The plugin checks the exact directory against the user and effective
configuration before importing any workflow at startup and on refresh.
If Codex cannot confirm trust, Maniple exposes neither project nor user
workflows. Open the trusted root directly
when working in a subdirectory. Try this request.

> Use the Maniple workflow-authoring skill to create an issue_key workflow
> that returns BUG-42 for issue number 42. Check its types.

### Update the Codex plugin

Finish active workflow runs before updating. If you registered the
marketplace **without `--ref`**, update Maniple to the latest stable
release with one command.

```sh
codex plugin marketplace upgrade maniple
```

If you registered **with `--ref`**, `marketplace upgrade` keeps the
selected tag. To switch to the latest stable release, remove the
marketplace registration and add it again without the pin.

```sh
codex plugin marketplace remove maniple
codex plugin marketplace add AlexCawl/maniple
codex plugin add maniple@maniple
```

You can now use `codex plugin marketplace upgrade maniple` for future
updates. To pin a different version or roll back, use the same three
commands with `--ref v0.2.0` on the `marketplace add` line, replacing
`v0.2.0` with the desired tag.

Check the installed version with `codex plugin list --marketplace maniple --json`.

### Check and refresh workflows

Put project workflows in `.agents/maniple/`. Use `~/.agents/maniple/` for
workflows you want in every trusted project. Both run in the current
project's working directory. A project workflow overrides a user workflow
with the same declared name, even if the filenames differ.

The skill runs the bundled checker without executing the workflow or writing
project configuration. For a direct check, substitute the installed version
and workflow path as needed.

```sh
plugin="${CODEX_HOME:-$HOME/.codex}/plugins/cache/maniple/maniple/0.3.0"
node "$plugin/dist/plugin/check.js" .agents/maniple/issue-key.ts
```

The checker and plugin resolve `"maniple"` to the bundled SDK, including in
local helpers. Keep other dependencies available to the importing file. A standalone
editor may report TS2307 and omit SDK completions without a local dependency.
The plugin leaves editor settings and `tsconfig.json` untouched.

Maniple reloads workflows and local ES module helpers inside either
`.agents/maniple/` tree automatically. Restart the server after changing a
CommonJS helper or a dependency outside these directories. Check the tool
list after an edit. Codex CLI 0.180.0-alpha.5.1 kept the old list in an
open chat even when calls already used the new code. If a tool or schema
is missing, refresh the client's tool list or open a new Codex chat at
the same trusted root. Let active calls finish before closing their chat
or reconnecting the server. No reinstall or configuration change is needed.

Ask Codex to call `issue_key` with `{"number":42}`. The final result is
`{"key":"BUG-42"}`.

### Disable or migrate

**Migrating workflows** — Move project files and their helpers from
`.agents/workflows/` to `.agents/maniple/`. Maniple ignores the old
location. Update any paths in your checker commands and TypeScript config.
To roll back, restore the previous plugin and workflow directory.

To disable the plugin server in one trusted project, put this section in its
`.codex/config.toml` and open a fresh chat.

```toml
[plugins."maniple@maniple".mcp_servers.maniple]
enabled = false
```

Check the effective registration with `codex mcp get maniple --json`.
A manual `[mcp_servers.maniple]` entry takes precedence. Keep that entry
to pin a project version. To switch to the bundled
server, remove the manual entry and any old `enabled = true` override.
Keep explicit disablement where desired. Existing workflow imports stay
the same. Remove the SDK link only if nothing else needs it.

To migrate from the local marketplace, finish active runs. Copy any explicit
disablement to the new plugin ID above before enabling the release. Remove
the local registration and follow the installation steps above.

```sh
codex plugin remove maniple@maniple-local
codex plugin marketplace remove maniple-local
```

To return to a local archive, use `maniple@maniple-local` in project overrides and
`maniple-local` in the checker cache path.

## Try the example

Use Node.js 24.12.0 or later, npm and a signed-in Codex CLI on `PATH`.
Review the [example workflow](examples/.agents/maniple/extract-issues.ts)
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
The client checks the result of that single call. The test times out after
180 seconds.

```json
{ "keys": ["BUG-42", "API-7"] }
```

### Connect Codex manually

After building Maniple, add the following entry to the trusted project's
`.codex/config.toml`. Replace both absolute paths. The working directory
selects the project whose workflows the server loads.

```toml
[mcp_servers.maniple]
command = "node"
args = ["/absolute/path/to/maniple/dist/mcp/stdio.js"]
cwd = "/absolute/path/to/maniple/examples"
```

Run `codex mcp get maniple --json` in the trusted project to check the
entry. Start a new Codex session and try this request.

> Call extract_issues with "Fix bug-42 after API-7. See BUG-42 for details."
> Show the returned issue keys.

### Use your own project with manual setup

Build Maniple in its checkout with `npm ci` and `npm run build`. The server
resolves `"maniple"` to its own SDK in both workflow directories. For
editor completion and local type checking, you can link that checkout.

```sh
npm install --save-dev --install-links=false /absolute/path/to/maniple
```

Set `cwd` in the MCP entry to your project's absolute path. Put the example
or your own workflow in `.agents/maniple/` under that directory. Use
ES modules and TypeScript that Node.js can run directly. Rebuild and
restart the server after changing Maniple itself.

### What runs on your machine

Only start the server in a trusted project. Discovery imports workflow
modules and their dependencies before listing tools. Top-level code,
workflow bodies and `exec()` run with the server process's host permissions.
Review them before connecting a client.

Codex selects the sandbox and approval policy from its local configuration.
Set agent restrictions there. Workflow prompts and data passed to an agent
go to the configured model.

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
when a nested workflow has stricter validation. The read-only `meta`
property exposes the name, description, schemas and supplied tool details.

Await the work you start. When the top-level handler finishes, Maniple stops
accepting new SDK calls from that run. An uncaught failure interrupts sibling
commands and agent turns. Subject to deadlines, the runtime waits for pending
operations and closes its sessions before returning. A caught error allows
the handler to recover and continue.

### Declare a result and tool hints

By default, TypeScript infers the result from `run`. With a Zod `output`,
the resolved handler result must match `z.input<typeof output>`. Each call,
including a nested one, parses the result once and returns a promise of
`z.output<typeof output>`. Invalid output rejects the call. Validation
shares the workflow's deadline and cancellation.

```ts
import { workflow, z } from "maniple";

const output = z.string().transform(Number).pipe(z.int().positive());
const issueNumber = workflow({
  name: "issue_number",
  title: "Extract issue number",
  description: "Read the number from an issue key",
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({ key: z.string().regex(/^[A-Z]+-\d+$/) }),
  output,
  run: ({ key }) => key.split("-")[1],
});

const number: number = await issueNumber({ key: "BUG-42" }); // 42
```

An optional nonblank `title` gives clients a display label. Calls still use
`name`. Supply only the boolean `annotations` that describe the whole workflow.

- `readOnlyHint` means the tool makes no changes.
- `destructiveHint` means changes may delete or overwrite existing data.
- `idempotentHint` means repeating the same call has no additional effects.
- `openWorldHint` means the tool may interact with an open environment such
  as the public web.

Maniple publishes explicit `false` values and leaves omitted hints unset.
These hints are advisory. Permissions, approvals and retries stay unchanged.

### Report progress and ask for input

Import `progress` and `elicit` from `"maniple"`. Nested workflows report to
the same caller. For example, inside an async workflow handler you can ask
which checks to run.

```ts
await progress({ progress: 1, total: 2, message: "Preparing checks" });
const answer = await elicit({
  message: "Which checks should run?",
  requestedSchema: z.object({ suite: z.enum(["unit", "integration"]) }),
});
if (answer.action !== "accept") return { skipped: answer.action };
const { suite } = answer.content;
await progress({ progress: 2, total: 2, message: `Running ${suite} checks` });
return exec("npm", ["run", `test:${suite}`]);
```

`progress({ progress, total?, message? })` resolves to `void`. Both numbers
must be finite. Increase `progress` with each update. Direct calls send
`notifications/progress` only when the client supplies a `progressToken`.
Tasks expose the latest update as `statusMessage` even without a token.
Clients may miss intermediate updates between polls.

`elicit({ message, requestedSchema })` takes a Zod object that can be shown
as an MCP form. Use enum IDs to choose among objects and look up the object
in the workflow. For a simple confirmation use `z.object({})`. An accepted
answer has `action: "accept"` and typed, validated `content`, which is `{}`
for a confirmation. `"decline"` and `"cancel"` have no content. Either action
lets the workflow continue. Missing form support, unrepresentable schemas
and invalid accepted content reject the call.

Use `elicit({ message, url })` for a step on another service. The client
handles navigation. The only result is `action`. Acceptance means the user
agreed to visit the URL. Verify completion with the service before relying
on it. In this example, `checkConnection()` is your own service check.

```ts
const { action } = await elicit({
  message: "Open the service to connect your account?",
  url: "https://example.com/connect",
});
if (action !== "accept") return { skipped: action };
return await checkConnection();
```

Use an absolute HTTPS URL. HTTP is allowed only for loopback development.
Keep credentials, personal data and pre-authenticated links out of URLs and
messages. The call rejects if the client lacks URL support or if you supply
both `url` and `requestedSchema`.

Questions in one run are shown one at a time. Each answer continues the
same execution. Waiting counts towards the original workflow deadline.
Without `timeoutMs`, Maniple adds no limit. Client timeouts can still apply.

## Timeouts

Set `timeoutMs` on a workflow definition to limit each invocation. The
timer starts before input validation and covers automatic session cleanup
for the top-level run. Nested workflows inherit the deadline and can set
a shorter one. Omitting `timeoutMs` adds no limit.
Values must be integers from 1 to 2,147,483,647 milliseconds.

An expired call rejects with `TimeoutError` from `maniple`. The error
includes the operation and its duration in milliseconds. An unhandled
timeout returns an MCP tool error. Manual cancellation stays distinct.

The timer can stop waiting for a promise and prevent further SDK work.
Synchronous JavaScript can delay timers. Existing side effects and
unmanaged operations can outlive the deadline.

## Agent calls

Agent calls require an active Maniple run with a harness adapter. The internal
Codex adapter runs turns on ephemeral App Server threads. It uses the local
profile. If the App Server exits, its conversations fail.
The next session starts a new server. Concurrent sessions share that server.
Maniple never replays a prompt after a disconnect.

When Codex asks to run a command, `agent()` and `session.run()` can show
the command, working directory and supplied reason in a confirmation form.
An explicit acceptance applies once to that live request. Missing form
support, incomplete details, a refusal or a failed confirmation cause
Maniple to decline the command and wait for the turn's outcome. It never
grants file change approvals, extra permissions or persistent policy
changes. Direct `exec()` calls run with the server's host permissions
without this confirmation.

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
`.agents/maniple/` or `~/.agents/maniple/`. Use the default export, as in
the `fix` example above. Use a unique name of 1–128
ASCII letters, digits, dots, underscores or hyphens and a nonempty description.
The input must convert to JSON Schema with an object at the root. This
restriction applies only to workflows published over MCP.

`tools/list` returns project workflows first, then user workflows whose
names remain available, in filename order within each directory. Missing
directories contribute no tools. Each directory must resolve inside its
own root. Discovery skips subdirectories, symbolic link entries and
`.d.ts` files. Put local helpers in a subdirectory. Keep side effects
inside `run` because module code runs again on reload.

Invalid exports, duplicate names in one directory, import failures and
unsupported schemas stop startup. On a failed reload, Maniple reports the
error on stderr and keeps the previous catalog while the project remains
trusted. Fix the file to resume updates. New calls see the published
version. Active calls keep their original code even when waiting for input.

Maniple advertises `tools.listChanged` and sends
`notifications/tools/list_changed` when visible definitions change.
On MCP 2026-07-28, use `subscriptions/listen` with `toolsListChanged: true`.
Legacy clients receive the notification directly. Implementation-only
edits need no list update. A fresh `tools/list` works without a subscription.

The server routes console logs to stderr. Reserve stdout for MCP messages.

### Inspect workflows over MCP

Both plugin and manual servers support `resources/list` and `resources/read`.
Use them to inspect these read-only resources without running a workflow.

- `maniple://docs/sdk` provides the [bundled SDK guide](plugins/maniple/skills/workflow-authoring/references/sdk.md)
  and examples offline, even when no tools are visible.
- `maniple://workflows/{name}/source` returns the active TypeScript entry file.
- `maniple://workflows/{name}/docs` returns its optional Markdown companion.
  Replace `.ts` with `.md` in the same directory. Maniple skips symlinks.

The URI uses the declared name. If `code-review.ts` declares `review`,
`maniple://workflows/review/source` returns `code-review.ts` and
`maniple://workflows/review/docs` returns `code-review.md` when present.
A project override hides both user files, even if it has no Markdown.
If the plugin cannot confirm project trust, only the SDK guide remains.

Resources refresh with the tools. A failed edit in a trusted project
leaves the last valid source and documentation available. After a text-only
edit, read the resource again. Its URI stays the same and no list change
notification is sent.

### Results and errors

Both launch modes advertise `io.modelcontextprotocol/tasks` through
`server/discover` on MCP 2026-07-28. Call the workflow once. Maniple checks
the client capabilities on each new `tools/call` request.

- If the request declares Tasks, the response contains `resultType: "task"`
  and a `taskId`. Poll `tasks/get` with that ID. For `input_required`, answer
  the pending questions by key with `tasks/update`. For `completed`, read
  the tool result in `result`.
- Otherwise, including on legacy connections, await the direct tool result.
  The MCP client can continue a question through `tools/call` with the
  supplied `requestState` and its answers. This resumes the same execution.

In either mode the final result contains the workflow's JSON object in
`structuredContent` and matching JSON text in `content`. Arrays,
scalars and null use a `result` field. A missing return becomes
`{"result":null}`. Independent requests can finish in any order.

With `output`, `tools/list` includes an `outputSchema` for this parsed
payload. `issue_number` publishes an object with a required integer
`result`. For transforms, finish with a representable schema such as
`.pipe(z.number())`. Wrap mixed object and non-object variants in an
explicit Zod object so every result has the same outer shape.

Validation, execution, timeout, cleanup and invalid JSON results produce
`isError: true` with an `error` message. If automatic session disposal also
fails, the original failure appears first. A completed task can carry such
a tool error. An unknown tool name is a protocol error.

Maniple keeps tasks and their results in memory until the stdio connection
closes. Catalog changes leave existing tasks intact. A fresh call starts
new work and may repeat side effects.

The client decides whether to wait or continue working while it polls.
Client timeouts apply independently of the workflow's `timeoutMs`. The
Codex plugin sets `tool_timeout_sec` to 3600. Polling and answering questions
never reset the workflow deadline.

### Cancellation

Cancel the active request for a direct call. For a task, send `tasks/cancel`
with its ID. Stopping a poll leaves the task running. Closing the stdio
connection stops all its runs and discards task results.

Cancelling one run interrupts its commands, agent turns and input waits.
Other runs continue. Dismissing a question returns `{ action: "cancel" }`
to the workflow. A cancelled run cannot start new SDK work or use a late
reply. Cleanup can continue after the client stops waiting.

Maniple starts closing sessions even if a handler or output validator
is waiting on an unresolved promise. Synchronous JavaScript blocks the event
loop. Unmanaged I/O can continue and a turn that ignores interruption can delay cleanup.
Cancellation leaves existing file changes in place.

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

Run `node --test tests/mcp.test.ts` to verify discovery, direct calls,
MCP Tasks, cancellation and error reporting over stdio.

Run `node --test tests/codex.test.ts` to check Codex startup, turn handling,
interruption, and cleanup.
These tests launch a local Node.js fixture over stdio. They need no Codex
installation, account, or model access.

### Package the Codex plugin

After `npm ci`, run `npm run build:plugin` with `tar` on PATH. It compiles
a fresh SDK and server, copies the locked runtime dependencies and skill,
and produces `dist/maniple-<version>.tar.gz` and its unpacked marketplace.
The [plugin manifest](plugins/maniple/.codex-plugin/plugin.json) sets the
version for the archive, installed entry point and SDK. Distribute the
archive intact, including the hidden marketplace and plugin manifests.

To install this local build, keep the unpacked directory as the marketplace
source. Run these commands from the checkout.

```sh
codex plugin marketplace add "$PWD/dist/maniple-0.3.0"
codex plugin add maniple@maniple-local
```

To prepare GitHub assets locally, run `npm run build:release -- v0.3.0`
with the tag matching the plugin version. This also builds
the local marketplace. The two files under `dist/release/` are the plugin
package `maniple-0.3.0.tgz` and the static npm metadata file `maniple`.
The build checks the packed files and computes SHA-512 from the final
archive. It publishes nothing.

Run `npm run test:release` after the release build. It uses a temporary
tagged SHA-256 Git repository and a local HTTPS server with a temporary
OpenSSL certificate. It checks installation and integrity failure, then
runs the plugin tests offline with npm blocked. Use macOS with
`sandbox-exec` or Linux with unprivileged user and network namespaces.

### Publish a Codex plugin release

1. Choose an unused version such as `0.3.0` or `0.3.0-rc.1`. Update the
   version in the [plugin manifest](plugins/maniple/.codex-plugin/plugin.json).
   Keep `.agents/plugins/marketplace.json` on `main` set to `latest`.
2. Run `npm ci`, `npm run check`, `npm run build:release -- v0.3.0`,
   `node --test tests/plugin.integration.ts` and `npm run test:release`
   with the selected tag. Commit the reviewed sources and manifests.
   Keep `dist/` out of Git.
3. From the reviewed commit, run `npm run tag:release -- v0.3.0` with
   your chosen tag. The command creates a local tag on a child commit
   that pins only the marketplace to this release. It uses a temporary
   detached worktree and ignores uncommitted changes. Inspect the result
   with `git diff HEAD v0.3.0`. Release builds and publication reject
   tags whose marketplace still points to Latest.
4. Push the prepared tag with `git push origin refs/tags/v0.3.0`.
   [Release Codex plugin](.github/workflows/release.yml) validates the
   tagged commit and tests both installations. Only the publishing job
   can write releases. It compares both asset digests with the tested
   files before publishing the draft. Prereleases leave the stable
   release marked latest.

If publication fails, inspect the failed run and its draft in GitHub
Releases. For a transient upload failure, delete only the matching failed
draft, keep its tag and rerun the failed job. If the release is already
public, leave it intact and use a new version for corrections.

For the first public release, verify anonymous downloads from a clean
profile. Run this from the matching source checkout with the published tag.

```sh
profile=$(mktemp -d)
mkdir "$profile/codex"
(
  cd "$profile" || exit 1
  env -i PATH="$PATH" HOME="$PWD" CODEX_HOME="$PWD/codex" GIT_TERMINAL_PROMPT=0 \
    codex plugin marketplace add AlexCawl/maniple --ref v0.3.0 &&
  env -i PATH="$PATH" HOME="$PWD" CODEX_HOME="$PWD/codex" \
    codex plugin add maniple@maniple
) &&
  MANIPLE_TEST_RELEASE_PROFILE="$profile/codex" node --test tests/plugin.integration.ts
```

Expect the pinned version and passing tests for the starter in two trusted
projects. Remove the temporary profile afterwards.

### Local plugin test

Run `npm run test:plugin` with the Codex CLI on `PATH`. It installs the
packaged marketplace in isolated profiles, checks trust and manual overrides,
and runs the installed [starter](plugins/maniple/skills/workflow-authoring/assets/issue-key.ts)
in two clean projects. It also checks SDK resolution and type errors in
both workflow directories, invokes updated tools on an open connection
and compares the tool lists in existing and new chats. No login or model
turn is needed.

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

The test starts two ephemeral threads in the repository root with your local
Codex permissions. It checks that Codex loaded the root `AGENTS.md` before
sending either thread a prompt. The prompts request no tool use.

The first turn returns the project language and vision filename as structured
data. The second must recall a random marker from the first. A fresh `agent()`
receives the same recall prompt and must return `NONE`. This checks conversation
history only. Both threads share the project files and local profile.

## Modules

- `src/sdk/` defines the workflow API exported through `src/index.ts`.
- `src/runtime/` owns execution scopes, deadlines and session lifetimes.
- `src/harnesses/` defines the adapter and session contracts and contains the Codex adapter.
- `src/plugin/` provides the bundled workflow type checker.
- `src/mcp/` discovers and refreshes workflows and serves them over stdio.
