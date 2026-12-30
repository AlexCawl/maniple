# Maniple

See [VISION.md](VISION.md) for the project goals.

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
  async run({ issue }) {
    await using developer = await session();
    await developer.run(`Fix this issue: ${issue}`);

    const review = await agent({
      prompt: `Review the changes against this issue: ${issue}`,
      output: z.object({ approved: z.boolean(), feedback: z.string() }),
    });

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

`await using` closes a session on scope exit. You can also call
`await developer.close()` explicitly. Closing is idempotent, rejects new
turns immediately, and waits for the current turn to finish. The runtime
closes remaining sessions when the run ends.

## Local commands

`exec(command, args?)` starts a program directly. Pass arguments as separate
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

| Command                | Purpose                                                |
| ---------------------- | ------------------------------------------------------ |
| `npm run typecheck`    | Check sources and tests with strict TypeScript.        |
| `npm run lint`         | Run ESLint.                                            |
| `npm run format:check` | Check formatting with Prettier.                        |
| `npm test`             | Run `tests/**/*.test.ts` with the Node.js test runner. |

Use `npm run format` to apply Prettier. Default tests run directly from
TypeScript without a build or a Codex login. Codex integrations are opt-in.
Use explicit `.ts` extensions for relative source imports. The build
emits ESM JavaScript and type declarations in
`dist/` and excludes tests.

Run `node --test tests/codex.test.ts` to check Codex startup, turn handling,
interruption, and cleanup.
These tests launch a local Node.js fixture over stdio. They need no Codex
installation, account, or model access.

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
