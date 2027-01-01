# Proposal

## Why

Clients only see the tool name, description and input schema today. Authors
need a way to distinguish a read-only review from a workflow that edits files.

## What Changes

- Accept an optional display title and MCP behavior hints on workflows.
- Include them in the tool catalog and announce visible edits.
- Keep execution, permissions and command approval decisions unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-tools` defines which metadata authors can publish and how clients
  observe changes.

## Impact

Affects workflow metadata, MCP discovery, authoring guidance and tests.
Existing tool names and calls remain valid.
