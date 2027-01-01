# Design

## Context

Both stdio entry points use `createServerFactory()`. Its low-level `Server`
resumes direct input rounds before looking up a workflow. The runtime
already accepts an abort signal and interaction callbacks per run.

## Goals / Non-Goals

Keep protocol choices inside the MCP adapter. Preserve one tool definition
and one execution path through the runtime. Exclude client-specific flags,
extra polling tools, persistent storage and changes to Codex settings.

## Decisions

### Select the response for each new invocation

Use the [SDK Tasks extension](https://ts.sdk.modelcontextprotocol.io/v2/servers/tasks.html)
on MCP `2026-07-28`. SDK 2.6 installs extensions through `McpServer`.
Register the existing tool and resource capabilities and handlers on its
underlying `server` after construction. This avoids installing default
catalog handlers and keeps workflow parsing inside the runtime deadline.
Keep the legacy server free of the extension.

Resolve direct continuations first, including invalid or replayed replies.
Look up a fresh call's workflow once. Unknown names remain protocol errors.
Check `declaresTasksExtension(ctx)` on this request. A connection can carry
calls with different capabilities. Neither the client name nor the protocol
version alone selects Tasks. Keep `calls.start()` for direct calls.

### Share execution and result conversion

Create the task before starting work. If creation fails, propagate the
error without running the workflow. Return the handle without awaiting
completion, even for fast workflows. Capture the selected workflow across
catalog reloads. Both modes use the same `runtime.run()`, output conversion
and error mapping. Never retry a task as a direct call, since commands
may already have changed files.

Settle the task with `handle.complete()` and the usual tool result, including
`isError: true` for workflow errors. Reserve `failed` for protocol failures.
Observe the execution promise through settlement so errors cannot escape
after the initial reply. Apply `outputSchema` to the final payload only.

### Route progress and questions through the task

- Write the latest progress value, optional total and message to
  `statusMessage` via `handle.status()`. A poll can miss intermediate
  updates. Keep token-based notifications on direct calls.
- Reuse the runtime question queue, form validation, URL checks and
  one-time command decisions. Pass each question to `handle.requireInput()`
  with a fresh key. Check form and URL support independently against the
  creating request. A task declaration alone grants neither capability.
- Let the SDK handle `tasks/update`. If a nested deadline or a closed
  approval invalidates one question while its parent continues, retire
  that key in the store with a cancel answer. Discard its result under
  the aborted question signal so later questions can proceed safely.

### Scope tasks to the stdio connection

Use one `InMemoryTaskStore` for the lifetime of the modern stdio connection.
Keep it across catalog changes. Use `ttlMs: null` because the SDK's default
24-hour expiry would interrupt a workflow with no deadline. The original
`timeoutMs` covers validation, input waits, execution and cleanup.

Suggest a 250 ms polling interval for local stdio tasks. The SDK defaults
to five seconds and [Codex waits before the first poll](https://github.com/openai/codex/blob/rust-v0.180.0-alpha.5.1/codex-rs/rmcp-client/src/tool_task.rs#L276-L294).
The shorter interval keeps fast calls and interactive questions responsive.

Honor request cancellation until the task is handed off. Then use the
task signal for the run. Ending a poll leaves work running. A
`tasks/cancel` request aborts only that task. Close the store on disconnect
to stop remaining work and discard results. A dismissed question returns
the user's decision to the workflow.

## Risks / Trade-offs

- Results occupy memory until disconnect. Keep only the SDK records,
  release run resources at settlement and avoid logging task IDs or results.
- A client may keep waiting while it polls. Document that scheduling,
  status display and client timeouts depend on the host.

## Assumptions to verify

Check extension negotiation and final output validation with the SDK
client. Verify separately that the packaged Codex plugin delivers the
final result to the caller. Client UI behavior is outside the contract.

## Migration Plan

Existing workflows require no edits. Clients without the extension retain
direct calls. Finish or cancel active tasks before restarting the server
to upgrade or roll back. A fresh call can repeat side effects.
