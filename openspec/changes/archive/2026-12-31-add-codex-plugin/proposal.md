# Author and run Maniple workflows in Codex

## Why

Codex users currently configure an MCP command and absolute paths manually.
Authors need guidance that matches the installed SDK and discovery rules.

## What Changes

- Offer a local Codex plugin with a shared workflow authoring skill.
- Let a trusted project enable its own Maniple server without embedding machine paths in the plugin.
- Provide a runnable starter and verify the installed plugin with an isolated Codex profile.

## Capabilities

### New Capabilities

- `codex-plugin` covers installation, project activation and workflow authoring in Codex.

### Modified Capabilities

## Impact

Adds marketplace metadata, plugin files, documentation and tests. Existing SDK
and manual MCP setups remain usable. Other harnesses and public distribution
are out of scope.
