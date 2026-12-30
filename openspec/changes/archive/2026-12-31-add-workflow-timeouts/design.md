# Timeout handling

## Context

The runtime already propagates manual cancellation to commands and agent
turns. A workflow can also run directly or inside another workflow.

## Goals / Non-Goals

Preserve existing call forms, MCP schemas and manual cancellation. Bound
asynchronous waits without adding workers or killing a shared App Server.

## Decisions

- Accept `timeoutMs` on a workflow definition and in a trailing options
  object for `exec`, `agent`, `session` and `session.run`. Session opening
  and each turn have independent limits. Validate against Node's positive
  signed 32-bit timer range to prevent silent delay coercion.
- Start the workflow timer before validation. Carry its signal through
  async context, including standalone calls. Compose child deadlines with
  the inherited signal so a child cannot extend its parent's deadline.
  Clear each timer on settlement.
- The runtime owns the entry workflow timer through session disposal.
  Expiry releases the caller and starts cleanup even for a stalled handler.
  Direct and nested calls own their own timers.
- Abort with an exported `TimeoutError` that identifies the operation and
  duration. The first abort reason wins. A local timeout leaves the parent
  usable. Unhandled timeouts use MCP's existing `failed` response.
- Race asynchronous waits against expiry and also signal the underlying
  work. Waiting alone could hang on an unresolved promise. Racing alone
  would leave the command or agent running. Reuse command termination and
  turn interruption. Close late session handles and discard late replies.

## Risks / Trade-offs

- Synchronous code can delay timers. The SDK cannot preempt JavaScript or
  undo side effects in user code.
- A harness can ignore interruption. Keep its turn busy until it settles
  and finish cleanup in the background if the deadline has already passed.
  Avoid terminating other runs on the same server.
