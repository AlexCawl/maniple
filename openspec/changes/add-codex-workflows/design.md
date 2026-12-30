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

### Maniple integration test

On 2026-12-29 UTC, `npm run test:codex` passed on macOS arm64 with Node.js
26.15.0, Codex CLI `0.180.0-alpha.5.1`, and the existing ChatGPT login.
The test completed three model turns in 10.3 seconds. Two distinct
ephemeral threads started with empty histories, no parent or fork links,
the root `AGENTS.md` in their instruction sources, and the requested
`readOnly` sandbox and `never` approval policy.

The first reply passed Zod validation with `English` and `VISION.md`.
The second turn returned the exact UUID supplied only in the first prompt.
A fresh `agent()` returned `NONE` for the same recall prompt. The configured
`computer-use` MCP server failed to start. This test did not require it.

### MCP integration test

On 2026-12-30 UTC, `npm run test:mcp:codex` passed on macOS arm64 with
Node.js 26.15.0, Codex CLI `0.180.0-alpha.5.1` and the existing ChatGPT
login. The MCP client discovered `extract_issues` through the built stdio
server, started a run and retrieved the same validated result twice.
The single Codex turn ran with a confirmed read-only sandbox and approval
policy `never`. The test took 4.7 seconds and returned `BUG-42` and `API-7`
in that order, with the duplicate removed.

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

Create one internal `createCodexHarness()` instance per project runtime.
Start `codex app-server --stdio` in the project directory on the first
session request. Share the initialization promise across concurrent calls.
Inherit the local environment, including `CODEX_HOME` when configured,
but remove `CODEX_THREAD_ID` and `CODEX_SESSION_ID` from the child environment.
Leave model selection, credentials, and permissions to the local profile.

Exchange one JSON message per line. Match replies to numeric request IDs,
keep server requests and notifications separate, and leave stderr for
diagnostics. Validate the response fields used by the adapter with Zod.
Reject a new thread with prior turns, parent or fork links, or persistent
storage. The harness owns the child process and closes stdin on disposal.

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

### Codex turn handling

Register one listener per active thread before sending `turn/start`. Buffer
completion events until the RPC supplies the turn ID, then replay them in
order. Ignore other turn IDs and remove the listener when the call settles.
Answer server requests immediately, even when their IDs match pending RPCs.
Decline command and file approvals, grant no permissions, and reply with
JSON-RPC error `-32601` for unknown methods.

Prefer the last `final_answer` message. Fall back to the last message without
a phase for providers that omit it. Ignore deltas, commentary, and partial
answers. A retry can follow an error notification, so only `turn/completed`
decides the outcome. Reject interruptions with `AbortError`.

Send `z.toJSONSchema(output, { io: "input" })` only on structured turns.
This describes the JSON before the SDK applies Zod transforms.

### Codex interruption and cleanup

Keep the active turn on its session. Share one interrupt promise per turn.
Wait for `turn/start` and replay buffered events before sending
`turn/interrupt` with both IDs. Skip the request if the turn already ended.
The RPC reports whether Codex accepted the request. The turn stays active
until its own outcome arrives, even if the interrupt RPC fails.

Closing blocks new turns immediately and allows interruption while waiting
for the active turn to settle. Send `thread/unsubscribe` once and accept
`unsubscribed`, `notSubscribed`, or `notLoaded`. Leave the shared server
running for other sessions.

On server exit, reject outstanding RPCs and turns, clear their listeners,
and skip further unsubscribe requests. Keep the first transport error and
leave the client stopped because ephemeral threads cannot be restored.
Harness disposal closes stdin and waits for process exit, with a one-second
grace period before forced termination.

### Read-only integration settings

Keep the live test outside the default test glob and give it a 180-second
timeout. Pass `sandbox: "read-only"` and `approvalPolicy: "never"` on
`thread/start` for this harness only. Check explicit overrides before
exposing a session. An internal callback checks thread IDs and instruction
sources without adding Codex-specific fields to the SDK. Release the thread
if any check fails.

### MCP workflow discovery

Treat the server's working directory as the trusted project root. Resolve
`.agents/workflows/` inside that root. Import regular `.ts` source files in
filename order using Node.js file URLs. Skip declaration files, file
symlinks and subdirectories. Keep shared helpers in a subdirectory. Importing
a module executes its top-level code outside the Codex sandbox.

Require one default callable with workflow metadata per module. Key a
read-only map by the declared name. Accept 1–128 ASCII letters, digits,
underscores, dots or hyphens and require a nonempty description. Keep both
source paths in duplicate-name errors. Build the full catalog before opening
stdio so invalid modules cannot leave a partial tool list.

Convert each Zod schema once with `io: "input"` and require an object root
for MCP tools. Preserve the callable for later execution through the runtime.
Use the low-level MCP TypeScript SDK v2 `Server` to handle `tools/list`
directly. This leaves input parsing and transforms with `workflow()`. Share
the catalog across protocol negotiation and list requests. Let `serveStdio`
own the connection and redirect console output to stderr before imports.
Restart the process to refresh the catalog.

### Background runs

Share one runtime, lazy Codex harness, and in-memory registry across the
stdio server's protocol instances. Dispose the harness when stdin ends.
Reserve `maniple_get_run` and `maniple_cancel_run` before publishing tools.

For each workflow tool call, store `running` under a fresh UUID and return
`{ runId }`. Schedule `runtime.run` with `setImmediate` so acknowledgement
precedes input parsing and synchronous work. The workflow parses its own
arguments once. Nested calls share the run. The short MCP request's lifetime
does not control background work.

Publish `completed` only after session cleanup. Snapshot the result with
`z.json()`, mapping a top-level `undefined` to `null`. Record validation,
execution, cleanup, and result errors as `failed` with a message.
`maniple_get_run({ runId })` reads the state without consuming it. Invalid
lookups are tool errors. Unknown workflow names are protocol errors. Send
each tool response as structured content and matching JSON text.

### Run cancellation

Store one `AbortController` per active run. Derive `running` or `cancelling`
from its signal. Replace the controller with the final state when the
runtime exits. Cancellation wins over late results and errors. Repeated
requests return the current state. Keep the public SDK unchanged.

Pass the signal through the existing run context. Check it before dispatch,
around input parsing and before returning results to the caller. Listen for
abort during each `agent()` or `session.run()` turn and call that handle's
`interrupt()`. Remove the listener when the turn settles. A rejected
interrupt still leaves the turn active. Wait for its actual outcome before
closing the handle. Keep the shared Codex App Server alive.

Pass the signal to `spawn`. Node can emit `AbortError` before the child
exits. Wait for `close` and allow one second after `SIGTERM` before sending
`SIGKILL` to the direct child. Track pending child closures, one-shot calls
and session openings per run. Drain them during cancellation even if
`Promise.all` has already rejected. Dispose explicit sessions once.

### Local MCP example

Keep the example under `examples/.agents/workflows/` and start the built
server with `examples/` as its working directory. The workflow imports the
public `maniple` package. Resolve this name to the SDK source for type
checking before a build. At runtime the workflow and server share the
built SDK and its run context.

Keep the live MCP test separate from the default tests. Use the same
stdio entry point as a configured client. Pass `--codex-read-only` to
request and verify the Codex thread overrides from the session test.
This option leaves host-side workflow code and commands unrestricted.
Use one MCP connection for discovery, execution and polling by ID. Stop
polling on any terminal response and close the connection on exit.

## Risks / Trade-offs

- Fresh history still allows shared files and configured memory. Memory isolation remains unverified.
- Local defaults can differ from the calling chat. Preserve permission boundaries and decline unsupported approval requests. Only load trusted code because workflows and `exec()` run on the host.
- Concurrent turns and cancellation have fixture coverage. Live Codex tests cover sequential turns and a background run over MCP.
- Synchronous workflow code can block the server's event loop. Retained results consume memory until the process exits.
- Cancellation is cooperative. Unmanaged work, descendant processes holding pipes open, or an unresponsive agent can delay completion.
