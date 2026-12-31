# Design

## Context

Both the packaged command and the MCP entry point force read-only mode.
Codex resolves project permissions when the request omits both overrides.

## Goals / Non-Goals

Keep fresh conversations and the existing SDK.
Caller metadata cannot describe the complete permission policy.

## Decisions

- Use `--codex-plugin` for trusted discovery and transport only. Both modes
  send only `cwd` and `ephemeral: true` to `thread/start`.
- Check thread freshness after acquiring the ID so rejected threads can be
  released. Reuse an in-progress close at run exit.

## Risks / Trade-offs

A local profile may allow edits even when the calling chat is read-only.
Reject unknown CLI options so obsolete configurations fail visibly.
Continue declining unsupported approval requests.
