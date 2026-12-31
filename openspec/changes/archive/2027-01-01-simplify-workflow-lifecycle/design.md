# Design

## Context

The SDK and Codex both track the active turn and pending close. The run only drains
pending operations on cancellation. See the failure cases in the proposal.

## Goals / Non-Goals

Keep direct and nested workflow calls, typed responses and a shared project connection.
Each MCP request owns one run. There is no retained job history.

## Decisions

- Bind a run scope through `AsyncLocalStorage`. Own a separate failure signal so
  stopping siblings cannot turn a failure into an MCP cancellation. Close admission
  before disposal, interrupt on failure and drain managed work on exit. Waiting
  for a rejected `Promise.all` alone leaves live siblings. On cancellation, stop
  waiting for user code so stalled handlers and validators cannot hold sessions open.
- Centralize deadline propagation in the runtime. Keep the entry limit through
  disposal and inherit tighter limits without comparing workflow function identities.
  A timed-out caller can return while the underlying operation finishes cleanup.
- Let the runtime own session state through validation and release. A harness
  starts a turn with a result and interrupt operation, then releases the conversation
  on request. The SDK supplies JSON Schema and parses replies. This avoids
  reimplementing session policy and Zod transforms for each adapter.
- Reconnect lazily for new sessions. Keep existing sessions bound to their original
  client because ephemeral conversations cannot be restored. Never retry a prompt.
- Await the runtime in `tools/call` with the request signal. The MCP SDK already
  correlates responses and handles cancellation. Drop the redundant run registry.
  Preserve the catalog and both stdio launch modes.
- Set `tool_timeout_sec` to 3600 in the shared plugin manifest generator so Codex
  can wait for multi-agent workflows. Keep SDK deadlines and manual registrations independent.
- Validate JSON at the MCP boundary. Return objects directly and wrap other
  values in `{ result }` for clients that require structured objects. Send matching
  JSON text. Report tool errors with the original failure before suppressed cleanup
  errors. Preserve one-shot error precedence.

## Risks / Trade-offs

- A nonresponsive adapter can delay cleanup. Workflow deadlines still bound the wait.
- JavaScript continuations can outlive a run. Guard SDK entry points and test delayed
  continuations. Arbitrary user code and unmanaged processes remain cooperative.
- Long workflows need a suitable client request timeout. Disconnection can
  cancel a call. Running it again starts fresh and can repeat side effects.

## Migration

Call the project tool once and read its response. Use MCP cancellation on the
pending request. Apply this plugin activation delta after the earlier profile
permissions change when archiving.
