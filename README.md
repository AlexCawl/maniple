# Maniple

Maniple runs local TypeScript workflows as MCP tools. A workflow can call
Codex, start commands and compose other workflows. The caller gets a run ID
immediately and can keep working while the workflow runs.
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
module code on the host. The plugin requests read-only Codex threads with
approval policy `never`. Workflow code and `exec()` retain host permissions.

Open Codex at a project root explicitly trusted in your Codex profile.
The plugin checks the exact directory against the user and effective
configuration before importing any workflow. If Codex cannot confirm trust,
only the two run controls are available. Open the trusted root directly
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

The skill runs the bundled checker without executing the workflow or writing
project configuration. For a direct check, substitute the installed version
and workflow path as needed.

```sh
plugin="${CODEX_HOME:-$HOME/.codex}/plugins/cache/maniple/maniple/0.2.1"
node "$plugin/dist/plugin/check.js" .agents/workflows/issue-key.ts
```

The checker and plugin resolve `"maniple"` to the bundled SDK, including in
local helpers. Keep other dependencies available in the project. A standalone
editor may report TS2307 and omit SDK completions without a local dependency.
The plugin leaves editor settings and `tsconfig.json` untouched.

After creating or editing a workflow, **open a new Codex chat at the same
root**. It loads the new schema and implementation together. Ask Codex to
call `issue_key` with `{"number":42}` and poll `maniple_get_run`. Keep the old
chat open to finish or cancel its runs. Run IDs belong to one connection
and a server restart discards them.

### Disable or migrate

To disable the plugin server in one trusted project, put this section in its
`.codex/config.toml` and open a fresh chat.

```toml
[plugins."maniple@maniple".mcp_servers.maniple]
enabled = false
```

Check the effective registration with `codex mcp get maniple --json`.
A manual `[mcp_servers.maniple]` entry takes precedence. Keep that entry
and your linked SDK to pin a project version. To switch to the bundled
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
The plugin supplies `maniple`. Manual setups need a project dependency.
Use a unique name of 1–128
ASCII letters, digits, dots, underscores or hyphens and a nonempty description.
The input must convert to JSON Schema with an object at the root. This
restriction applies only to workflows published over MCP.

`tools/list` returns workflows in filename order with their declared names,
descriptions and input schemas, followed by the built-in tools
`maniple_get_run` and `maniple_cancel_run`. Both names are reserved. A missing
or empty directory leaves only these two tools. Discovery skips subdirectories,
symbolic link entries and `.d.ts` files. The workflow directory must resolve
inside the project. Invalid exports, duplicate or reserved names, import
failures and unsupported schemas stop startup. Open a new chat for plugin
changes or restart a manually configured server.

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
codex plugin marketplace add "$PWD/dist/maniple-0.2.1"
codex plugin add maniple@maniple-local
```

To prepare GitHub assets locally, run `npm run build:release -- v0.2.1`
with the tag matching the plugin version. This also builds
the local marketplace. The two files under `dist/release/` are the plugin
package `maniple-0.2.1.tgz` and the static npm metadata file `maniple`.
The build checks the packed files and computes SHA-512 from the final
archive. It publishes nothing.

Run `npm run test:release` after the release build. It uses a temporary
tagged SHA-256 Git repository and a local HTTPS server with a temporary
OpenSSL certificate. It checks installation and integrity failure, then
runs the plugin tests offline with npm blocked. Use macOS with
`sandbox-exec` or Linux with unprivileged user and network namespaces.

### Publish a Codex plugin release

1. Choose an unused version such as `0.3.0` or `0.3.0-rc.1`. Update the
   plugin manifest and the version reported by `src/mcp/server.ts`.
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
    codex plugin marketplace add AlexCawl/maniple --ref v0.2.1 &&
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
in two clean projects. It also checks SDK resolution, type errors and
catalog refresh during an active run. No login or model turn is needed.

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
- `src/plugin/` handles trusted plugin discovery and isolated type checking.
- `src/mcp/` serves trusted workflows and run management tools over stdio.
