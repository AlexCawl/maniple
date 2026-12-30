# Local Codex plugin

## Context

The server discovers modules from its working directory. Importing them can
run host code. A second SDK copy would split the run context between the
server and workflows.

## Goals / Non-Goals

Reuse the existing SDK, stdio entry point and run lifecycle. Keep authoring
available without starting the server. Avoid global project selection,
generated per-workflow skills and a separate distribution of the runtime.

## Decisions

- Register only `plugins/maniple` in the repository marketplace. Use the
  native Codex manifest and omit `cwd` in `.mcp.json`. In a local probe
  on Codex CLI 0.180.0-alpha.5.1 the portable manifest started stdio in
  the plugin cache. The native format used the thread working directory,
  even when the App Server started elsewhere.
- Disable the server by default. Opt in through the trusted project's
  plugin settings. Start Node with the project-relative path to the
  linked Maniple build and `--codex-read-only`. Forward `CODEX_HOME` so
  child Codex processes use the selected profile. This avoids shell
  interpolation, automatic downloads and machine-specific paths.
- Ship one self-contained skill with a copyable, model-free starter.
  Type-check it with the repository and exercise the same file through
  the installed plugin. Keep the Codex CLI check opt-in with a temporary
  profile.

## Risks / Trade-offs

- The plugin expects Codex at the project root and a local
  `node_modules/maniple`. Keep manual MCP configuration available for
  other layouts. Use only one registration for the server.
- Read-only settings apply to Codex threads. Authors must review imports
  and commands before enabling discovery. Disabling the project setting
  and restarting Codex stops future automatic imports.
- Plugin formats and project overrides vary with Codex versions. Verify
  effective settings, discovery and execution on a real CLI before release.

## Verification

Codex CLI 0.180.0-alpha.5.1 installed the plugin in a temporary profile.
The server stayed disabled before project trust and outside the enabled
project. App Server listed `maniple:workflow-authoring`, discovered the
copied starter and returned `{"key":"BUG-42"}` for `{"number":42}`.
A separate workflow confirmed the server received the temporary
`CODEX_HOME`. These checks used no model turns.
