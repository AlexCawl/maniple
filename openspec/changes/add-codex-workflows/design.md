# Local workflow architecture

## Context

The [proposal](proposal.md) covers the first end-to-end workflow.

### Codex App Server experiment

On macOS, a standalone client launched `codex app-server --stdio` with CLI
`0.180.0-alpha.5.1`, the existing Codex home, and no parent conversation IDs.
It used the Maniple checkout as `cwd`. No Maniple code was involved.

| Probe | Observed result |
| --- | --- |
| `account/read` | Existing ChatGPT login worked without a separate API key. |
| `thread/start` | Fresh ephemeral thread, zero initial turns, no parent or fork. Both user and project `AGENTS.md` loaded. |
| Defaults | `openai`, `gpt-6.3-astra`, `xhigh`, `priority`, `workspace-write`, `on-request`. Both test turns used explicit `readOnly` and `never` overrides. |
| `skills/list` | 143 enabled skills (7 project, 130 user, 6 system). The agent named all seven OpenSpec skills and read local skill metadata. |
| `mcpServerStatus/list` | Four servers advertised 307 tools (`codex_apps` 298, `node_repl` 4, `cua_repl` 3, `kotlinlang` 2). `codex_app` was disabled. The configured `computer-use` executable was missing. |
| First turn | Read `AGENTS.md` and `VISION.md`, identified English, Codex, and four principles. A completed `node_repl.js` call returned 703 for 37 × 19. |
| Second turn | Returned a random marker supplied only in the first turn. Both turns completed on the same thread. |

A second ephemeral thread confirmed the MCP inventory with the desktop tool
pipe available. Only `node_repl` was exercised. Both clients unsubscribed and
exited cleanly. These counts describe one installation.

## Goals / Non-Goals

Keep workflow code portable. Start with Codex. Defer Claude Code, Qwen Code,
automatic harness selection, persistent jobs, and a hosted service.

## Decisions

| Boundary | Responsibility |
| --- | --- |
| SDK | `workflow()` declares a name, description, Zod input schema, and TypeScript body. Expose `agent()`, `session()`, and `exec()` to that body. |
| Runtime | Run TypeScript control flow and nested workflows locally. Own each run's commands, sessions, cancellation, and result. Validate inputs and structured agent replies with Zod. |
| MCP server | Discover trusted `.agents/workflows/*.ts` files. One server publishes each workflow as a tool. Return a run ID immediately and expose status, result, and cancellation by ID. |
| Harness adapter | Implement `createSession()` and the session's `run()`, `interrupt()`, and `close()` operations. Keep harness-specific IDs and events inside the adapter. |

Use an in-memory run registry for the first version. This keeps the original
chat available without a daemon. Results remain available while the server runs.

### Workflow calls

`workflow({ name, description, input, run })` returns a function. Its frozen
`meta` contains the name, description, and original Zod schema. The handler
stays in the closure so callers always go through validation. Re-export
`z` from the SDK to let workflow authors use the same Zod dependency.

The caller supplies `z.input<Schema>`. Each call awaits `parseAsync` before
passing `z.output<Schema>` to the handler. This supports defaults, transforms,
and asynchronous validation. Infer the result from the handler and return
a promise for both synchronous and asynchronous handlers.

Call nested workflows directly. The runtime binds the project directory,
session factory, and abort signal once per top-level run using Node.js
`AsyncLocalStorage`. Nested calls share this context without opening a
session. Pure workflows also work outside the runtime.

### Agent calls and session lifetime

Use the active run's session factory for both SDK calls. Each `agent()`
opens a new handle for one turn and awaits its closure in `finally`.
`session()` keeps a handle across turns and implements `Symbol.asyncDispose`
for `await using`. The runtime uses a per-run `AsyncDisposableStack` to
close any remaining sessions on return or failure.

Track a session's active turn through reply validation. Reject overlapping
turns to keep conversation order explicit. Closing blocks new turns, waits
for any active turn to settle, and shares one close promise across callers.

The adapter receives the prompt and optional Zod schema for that turn. It
returns the final message as text. For structured replies, the SDK decodes
JSON and awaits `parseAsync`, including when the adapter supports native
structured output. The schema's output type determines the result type.

### Command execution

Use Node.js `spawn` with an argument array and no shell. Inherit the active
run's directory and abort signal. Check for cancellation before spawning
and pass the signal to the child process. Without a run, use the Node.js
process's working directory.

Ignore stdin and consume both output pipes concurrently as UTF-8. Wait for
the child to close before returning `{ exitCode, stdout, stderr }`. Leave
the interpretation of exit codes to the workflow. Propagate launch errors
and cancellation as rejected promises.

### Package and development tools

Keep the SDK, runtime, harness adapters, and MCP integration in one npm
package. Only the SDK is exported from the package root. The runtime binds
an injected harness to an absolute project directory, so tests can substitute
a local fake without starting Codex.

Use Node.js 24.12.0 or later to run TypeScript tests with `node:test`.
Restrict source syntax to types Node.js can erase. Use strict TypeScript
to check sources and tests, then compile only `src/` to ESM and declarations
under `dist/`. Keep the build separate from `npm run check`, which runs type
checking, ESLint, Prettier, and tests without editing files.

### Codex adapter

The MCP server receives calls from the original chat. In the other direction,
the runtime acts as a client of a separate local Codex App Server. This lets
the workflow drive each turn without involving the parent model.

1. Initialize JSON-RPC over stdio with `initialize` and `initialized`.
2. Open each session with `thread/start` using the project directory and
   `ephemeral: true`. Keep its thread ID. Implement `agent()` as one turn in
   a new session with cleanup in `finally`.
3. Each `session.run()` sends `turn/start` on that thread, with `outputSchema`
   for structured replies when supported. Route events by
   thread and turn ID. Collect the final `agentMessage` from `item/completed`.
   Check `turn/completed` for success, failure, or interruption before returning.
4. Interrupt active turns with `turn/interrupt`. On close, reject new calls
   and send `thread/unsubscribe`. Stop owned processes on shutdown.

## Risks / Trade-offs

- Fresh history still allows shared files and configured memory. Memory isolation remains unverified.
- Local defaults can differ from the calling chat. Preserve permission boundaries and decline unsupported approval requests. Only load trusted code because workflows and `exec()` run on the host.
- Concurrent turns, cancellation, structured output, and background MCP delivery still need integration tests. The probe covered sequential turns only.
