# Publish the Codex plugin through GitHub Releases

## Why

Installing the self-contained plugin currently requires downloading, extracting
and keeping a local marketplace. Codex can instead fetch a complete plugin
from a public GitHub Release during installation.

## What Changes

- Publish a tested plugin archive and static npm metadata through GitHub
  Actions when a maintainer pushes a matching version tag.
- Let users register the tagged GitHub marketplace and install the pinned
  version with the Codex CLI. Keep compiled files out of Git and avoid
  publishing to an npm registry.
- Verify that the installed starter can be checked and run without further
  downloads. Keep the local marketplace available for development.

## Capabilities

### New Capabilities

### Modified Capabilities

- `codex-plugin` gains versioned GitHub releases and installation from their
  assets through the marketplace's npm source.

## Impact

Builds on `make-codex-plugin-self-contained`. Affects the marketplace
manifest, packaging scripts, GitHub Actions, installation tests and README.
Installation requires Git and the npm CLI alongside Codex and Node.js.
Workflow APIs, project trust and manual MCP setup stay unchanged.
