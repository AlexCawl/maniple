# Design

## Decisions

- Wait for cleanup once. Ignore a release failure only while propagating
  an earlier failure. Keep cancellation and deadline handling intact.
- Check thread IDs and project instructions in the integration test using
  the real App Server replies. Keep thread freshness validation in the adapter.
- Resolve `#plugin` to the plugin manifest in both package layouts so Codex
  and MCP report the same version without separate version constants.

## Trade-offs

The caller sees the actionable failure. A secondary cleanup failure is discarded.
