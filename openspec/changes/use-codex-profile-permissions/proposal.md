# Proposal

## Why

The plugin forces every Codex agent into read-only mode, so workflows cannot
delegate edits even when the local profile allows them.

## What Changes

- **BREAKING** Remove the MCP read-only option. Both launch modes use the
  local Codex sandbox and approval policy.
- Simplify session startup and release rejected or closing sessions reliably.

## Capabilities

### Modified Capabilities

- `codex-plugin` uses project defaults for agent calls.
- `agent-sessions` uses local permissions and releases rejected threads.

## Impact

The plugin launcher, Codex adapter, session cleanup and documentation change.
The workflow API and project trust checks stay unchanged.
