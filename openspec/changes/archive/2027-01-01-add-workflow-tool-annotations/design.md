# Design

## Context

`workflow()` freezes metadata. Discovery builds MCP tools from it and
the catalog compares complete published definitions on refresh.

## Goals / Non-Goals

Give clients author-supplied descriptions of side effects. Keep sandbox
settings, approval routing and retry behavior unchanged.

## Decisions

- Expose `title` beside `name` and a typed `annotations` object with the
  four [MCP hints](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html#annotate-the-tool).
  A closed set catches misspellings and keeps protocol-specific metadata
  outside the other workflow options.
- Validate a nonblank title and strict boolean fields. Copy and freeze
  the hints with the workflow metadata so later mutation cannot silently
  change a published tool. Check imported metadata during discovery too.
- Project only supplied fields into the tool. Leave defaults to the client.
  Inferring hints from a workflow body would miss nested calls and
  conditional side effects. Reuse catalog comparison and notifications.

## Risks / Trade-offs

Hints can be inaccurate. Document their advisory role and verify that
requesting a command approval still follows the existing form path.
Clients may cache the old title or hints until they refresh their list.
