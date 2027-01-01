# Proposal

## Why

Callers can inspect a workflow's input schema, but they must guess the
structure of its result. A typed agent reply only covers that agent's turn.

## What Changes

- Allow an optional Zod `output` on a workflow. Validate the handler's
  result on direct, nested and MCP calls.
- Advertise the corresponding MCP `outputSchema` for the JSON the caller
  receives. Preserve existing result shapes and inference without `output`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-execution` defines the parsed return type and validation lifetime.
- `workflow-tools` publishes the result schema and reports invalid output.

## Impact

Affects workflow types, execution, discovery, authoring guidance and tests.
Existing workflows require no edits.
