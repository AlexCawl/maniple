# Workflow and operation timeouts

## Why

A stalled command, agent or workflow can keep a run open indefinitely.
Authors need a way to stop waiting and handle a slow step independently.

## What Changes

- Allow optional timeouts for workflows, commands, agent calls, session opening and individual turns.
- Interrupt affected work, reject late results and let a caller recover from a local timeout.
- Report unhandled timeouts through the existing MCP failure response.

## Capabilities

### New Capabilities

- `workflow-timeouts` covers time limits, nested calls, interruption and timeout reporting.

### Modified Capabilities

## Impact

The SDK and runtime share timeout handling. Existing calls keep their current
behavior when no timeout is set. No new dependencies or MCP tools are needed.
