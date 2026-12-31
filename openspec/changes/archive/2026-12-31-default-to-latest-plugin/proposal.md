# Install the latest stable Maniple plugin by default

## Why

Omitting `--ref` currently installs the version recorded on `main`. Users
should be able to install the latest stable release without looking up a tag and
still select a known version for a reproducible installation.

## What Changes

- Register with `codex plugin marketplace add AlexCawl/maniple`. Resolve
  GitHub's Latest release at `codex plugin add maniple@maniple` time,
  excluding drafts and prereleases.
- Preserve `--ref v<version>` for explicit release selection, including
  prereleases and rollback to older versions.
- Verify both paths against different versions and document how to switch
  between them. Leave installed plugins unchanged until users act.

## Capabilities

### New Capabilities

### Modified Capabilities

- `codex-plugin` gains default release selection alongside the tagged
  installation covered by `publish-codex-plugin-releases`.

## Impact

Affects the GitHub marketplace, release preparation and validation,
installation tests and documentation. The local developer marketplace,
plugin ID, SDK, MCP server and project trust rules stay unchanged.
