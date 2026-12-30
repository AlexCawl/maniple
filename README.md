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
TypeScript without a build or a Codex login.
Use explicit `.ts` extensions for relative source imports. The build
emits ESM JavaScript and type declarations in
`dist/` and excludes tests.

## Modules

- `src/sdk/` defines the workflow API exported through `src/index.ts`.
- `src/runtime/` tracks background runs and opens sessions through an injected harness.
