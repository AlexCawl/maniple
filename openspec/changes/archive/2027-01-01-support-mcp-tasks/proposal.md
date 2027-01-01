# Proposal

## Why

Maniple always returns workflow results through `tools/call`. Clients that
support MCP Tasks can track long runs, answer questions and collect results
by ID without keeping the initial request open.

## What Changes

- Keep one typed tool per workflow. Return a task for every new call that
  declares the MCP Tasks extension. Keep direct calls for all other clients.
- Let clients read status and results with `tasks/get`, answer questions
  with `tasks/update` and stop work with `tasks/cancel`.
- Run each workflow once. Preserve output schemas, tool errors, command
  approvals, deadlines and cleanup in both modes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-tools` covers mode selection, task results, progress, input and
  cancellation. This replaces the current prohibition on advertising Tasks.
- `workflow-timeouts` covers delivery of timeout errors after a tool call
  has returned a task.

## Impact

Both stdio launch modes use the installed MCP TypeScript SDK. The change
affects the MCP adapter, tests and documentation. Workflow authors keep
the same TypeScript API. Client scheduling and recovery after a server
restart are outside this change.
