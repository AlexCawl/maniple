# Run TypeScript workflows from Codex

## Why

Developers should be able to delegate a repeatable task such as fixing, testing,
and reviewing a change while they continue using the original chat. A local
Codex App Server experiment confirmed that a separate client can run multiple
turns with the existing ChatGPT login.

## What Changes

- Let developers combine typed workflows, local commands, and agent calls in TypeScript.
- Give each agent a fresh conversation and allow explicit session reuse.
- Expose workflows as MCP tools that start background runs and let callers retrieve results or cancel.

## Capabilities

### New Capabilities

- `workflow-execution` covers typed inputs, composition, commands, and structured results.
- `agent-sessions` covers conversation isolation, continuity, and session lifetime.
- `workflow-tools` covers MCP discovery and control of background runs.

### Modified Capabilities

## Impact

First implementation in this repository. It requires a local TypeScript runtime,
Zod, MCP support, and a signed-in Codex installation. Other harnesses are future work.
