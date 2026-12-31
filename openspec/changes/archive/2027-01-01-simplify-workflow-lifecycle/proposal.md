# Proposal

## Why

Callers must poll for workflow results even when they want one answer.
After a failure, a sibling can still edit files and cleanup can hide the cause.

## What Changes

- Give the runtime sole ownership of running operations, session state and deadlines.
- Stop outstanding SDK work when the root handler fails and reject late work from a finished run.
- Preserve both workflow and cleanup diagnostics in MCP. Let new sessions reconnect after Codex exits.
- **BREAKING** Return the workflow result in the original MCP call. Remove background IDs, polling and both run controls. Cancel through MCP.

## Capabilities

### Modified Capabilities

- `workflow-execution` defines when SDK work can start and how it ends with its run.
- `agent-sessions` defines recovery for new conversations.
- `workflow-tools` lists only project workflows and returns their results or errors directly.
- `workflow-timeouts` reports timeouts to the caller.
- `codex-plugin` exposes only project tools and allows one hour per call.

## Impact

Keep the public SDK, workflow input schemas, local permissions and parallelism.
Update the internal harness, runtime, MCP server, plugin instructions, tests and documentation.
