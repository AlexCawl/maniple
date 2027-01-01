# Design

## Context

Both launch modes share `createServerFactory()`. Discovery selects tools by
declared name, project first, then discards the filenames. The catalog
already watches both roots and replaces its state after a successful reload.

## Goals / Non-Goals

Keep one definition of which workflows a client can inspect and run.
Leave the TypeScript API, approvals and execution path unchanged. Exclude
diagnostics, a separate examples resource, helper files and run history.

## Decisions

### Publish guidance once per server

Pass the exact [workflow instructions](specs/workflow-tools/spec.md) to
the existing low-level MCP `Server`. The 247-character line puts workflow
selection first and gives clients without the skill a direct SDK URI.
Repeating this text on every tool would obscure each workflow's purpose.
The client decides what to show the model and whether to call a tool.

### Bundle one SDK guide

Keep a self-contained English Markdown reference with inline examples in
`plugins/maniple/skills/workflow-authoring/references/sdk.md`. Cover the
exports of `src/index.ts`, including workflow schemas, agent calls, sessions,
commands, interaction and timeouts. Link the skill to the same guide.
Resolve it relative to the existing `#plugin` manifest. The package builder
already copies the whole plugin tree. This keeps the guide aligned with
the installed SDK even when the working directory has no Maniple files.

### Publish concrete resources from the active catalog

- List the guide and the exact URIs for visible entries. Return an empty
  `resources/templates/list` so clients can discover optional docs without
  guessing which workflows have them. Use `text/markdown` for guides and
  `text/typescript` for source. Return one text item per read.
- At discovery, capture the winning entry file and its optional same-stem
  `.md` as UTF-8. Reuse the root checks and accept only regular files.
  Skip symlinks. Derive URIs from the declared name. Match reads against
  the published URI map and raise the SDK's `ResourceNotFoundError` on a
  miss. A request never supplies a filesystem path.
- Capture TypeScript from the Node loader during discovery, keyed by the
  revisioned module URL. One workflow may import another before discovery
  reaches its file. Capturing the first load keeps the published source
  consistent with the callable even if the file changes during import.
  Remove the hook when discovery finishes or fails.
- Publish the text with the validated tools in one catalog update.
  Reading files on demand could expose a failed edit alongside the previous
  callable. A failed trusted reload preserves both. A failed plugin trust
  check clears both workflow roots immediately on refresh. Keep the
  packaged guide independent of project trust.

### Refresh the resource list independently

Compare resource descriptors separately from tool definitions and text.
Reuse the catalog listener and SDK `sendResourceListChanged()` for list
changes. Legacy clients receive the notification directly. Modern clients
opt in with `resourcesListChanged`. Fresh reads pick up text edits without
per-resource subscriptions. [MCP resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources)

## Risks / Trade-offs

- The catalog retains a copy of the visible source and Markdown. Limit
  it to entry files and their companions. Document that connected clients
  can read both project and user workflow text.
- Clients may omit instructions when no tools are visible or cache an old
  list. Verify the protocol responses directly. The SDK guide remains
  addressable even when the client hides the instructions.

## Migration Plan

Existing workflows need no edits. Authors can add a sibling Markdown file
at any time. Reverting the server removes resource access and instructions
without changing the workflow files.
