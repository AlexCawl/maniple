# Proposal

## Why

A workflow may need the user to finish a step on another service. An MCP
form is unsuitable for entering third-party credentials.

## What Changes

- Let a workflow ask the client to present a URL through `elicit()`.
- Resume the same execution with the user's decision. The workflow verifies
  completion with the external service before relying on it.
- Keep forms and one-time Codex command confirmations unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-execution` defines the URL request and its action-only result.
- `workflow-tools` covers client capabilities, continuation and cancellation.

## Impact

Affects the interaction API, runtime, stdio server, documentation and tests.
Maniple will neither host a callback service nor manage OAuth credentials.
