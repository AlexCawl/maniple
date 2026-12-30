# Install Maniple once in Codex

## Why

The current plugin expects a locally built checkout, a dependency link and a
project configuration entry. Installing the plugin once should let users ask
Codex to create and run a workflow in any trusted project.

## What Changes

- Distribute the built MCP server, runtime, SDK, dependencies and authoring
  skill together through a Codex marketplace.
- **BREAKING** Replace the plugin's per-project opt-in and linked SDK with
  automatic activation in trusted projects using the bundled SDK. Respect
  explicit disablement. Keep manual MCP setups usable.
- Support unchanged imports from `"maniple"` in projects without a Node.js
  package. Require no checkout, build, npm install, initialization command
  or edits to project settings.
- Let Codex discover new and edited workflows after authoring. Verify the
  refresh path and provide type checking without changing the project.

## Capabilities

### New Capabilities

### Modified Capabilities

- `codex-plugin` changes installation, project activation and authoring.
  The baseline comes from the archived `add-codex-plugin` change.

## Impact

Affects plugin packaging, startup, workflow loading, skill instructions,
integration tests and installation docs. The public workflow API, MCP run
protocol and other harnesses stay unchanged.
