# Proposal

## Why

A typed workflow can run commands and agents for minutes. The caller needs
progress, a way to answer questions and a way to stop the run. Authors also
need the server to pick up workflow changes while it is running.

## What Changes

- Keep one typed MCP tool per workflow and return its result through
  `tools/call`. An answer to a form continues the same execution.
- Expose `progress()` and `elicit()` to workflows. Forward one-time Codex
  command approvals through the same form mechanism.
- Extend request cancellation to pending interactions. Preserve command,
  agent and session cleanup.
- **BREAKING** Replace `.agents/workflows/` with `.agents/maniple/`.
  Also load `~/.agents/maniple/`. Project names take precedence.
- Refresh the live tool catalog and publish MCP list changes. Clients that
  cache tools may need a refresh or reconnect.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-tools` covers discovery, direct calls, progress, form responses,
  cancellation and live catalog updates.
- `workflow-execution` defines the typed workflow APIs and their lifetime.
- `agent-sessions` routes command decisions to the requesting Codex turn.
- `codex-plugin` covers trusted activation, authoring and refresh guidance.

## Impact

Both stdio entry modes, the workflow SDK, the Codex adapter, the authoring
skill, examples and tests change. MCP Tasks, background execution, polling
tools and recovery after a server restart are out of scope.
