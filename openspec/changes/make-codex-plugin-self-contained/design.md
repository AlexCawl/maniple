# Self-contained Codex plugin

## Context

Version 0.1.0 started `node_modules/maniple/dist/mcp/stdio.js` with
`--codex-read-only` after per-project enablement and SDK linking. The
server imports workflow modules at startup and keeps run IDs in memory.

## Goals / Non-Goals

One installation should support unrelated repositories, including projects
without JavaScript tooling. Keep workflows portable and the manual stdio
entry point usable. Public directory submission, npm publication, other
harnesses and editor extensions are outside this change.

## Decisions

### Deliver the built plugin

Build a versioned marketplace artifact containing the plugin manifests,
authoring skill, starter, MCP server, SDK, declarations and runtime
dependencies. Test the files that Codex actually installs. Ship a usable
marketplace source with built assets, since a source checkout alone lacks
the server. Resolve executable paths from the installed plugin. Keep the
existing Node.js 24.12+ runtime requirement for the first supported host.
Avoid runtime downloads and writes to the project.

`npm run build:plugin` compiles into a fresh versioned directory, copies
production packages selected by the npm lockfile, generates the native
MCP launch manifest and archives the entire marketplace. The integration
test extracts this archive outside the checkout before installing it.

### Bind discovery to trusted projects

Verify the active project root and its trust through Codex before any
project import. A working directory, a repository file or the presence of
workflows cannot establish trust. If identity or trust is unavailable,
skip discovery and explain why. Preserve explicit disablement and avoid
duplicate servers for existing manual setups. Keep one catalog and run
registry per project, forward `CODEX_HOME` and retain `--codex-read-only`.
Read-only threads leave host-side imports and commands unrestricted.

### Share one SDK

Resolve the exact specifier `"maniple"` to the bundled SDK before loading
workflow modules and their helpers. A second SDK would split the async
run context. Scope resolution to the plugin process. Keep other imports
and the manual server unchanged. Load workflow TypeScript as ESM without
requiring project package settings.

Use the bundled declarations for an isolated type check through the skill.
Avoid generating `tsconfig.json`, dependency links or editor settings.
Evaluate editor completion separately from runtime resolution and document
what works in a clean project.

### Refresh the catalog

Use a session-based MCP stdio connection for the plugin. In the CLI probe
neither a list-change notification nor `config/mcpServer/reload` refreshed
the current inventory. Codex reused a stateless connection even for new
threads at the same root. With the SDK's `StdioServerTransport` a new thread
gets a fresh process, catalog and registry. The original thread can still
finish its runs using its previous schema and handler. The manual server
keeps its existing transport negotiation.

## Host verification

Codex CLI 0.180.0-alpha.5.1 installed a native plugin in an isolated
profile. With no MCP `cwd`, each process ran in the thread directory,
even when the App Server started elsewhere. Native MCP arguments and
environment values left `${PLUGIN_ROOT}` literal. Use a Node bootstrap
with the installed version under `$CODEX_HOME/plugins/cache/maniple-local/maniple/`
(default home `~/.codex`). The version comes from the packaged manifest.
The host copied dependencies and gave a manual `mcp_servers.maniple`
registration precedence over the plugin.

The host started stdio in trusted, untrusted and unknown directories.
App Server `config/read` with `includeLayers` returned a user layer with
an exact `projects[absolutePath].trust_level` of `trusted`, `untrusted`
or no entry respectively. Require explicit user trust for the physical
thread directory and matching effective configuration. Never infer trust
from an ancestor, a project layer or a successful MCP launch.

The installed server uses Node's synchronous resolution hook for the
exact `maniple` specifier and loads workflow TypeScript as ESM. On Node
24.12.0 and 26.15.0 a helper opened a session in the active run despite
a conflicting local package. Other imports kept their project resolution.

The checker uses the bundled TypeScript compiler API with explicit paths
to the SDK declarations and Node types. TypeScript 6.0.3's separate
`tsserver` reported TS2307 and offered no SDK exports in an inferred
project with no local dependency. The plugin does not change editor settings.

## Risks / Trade-offs

- A stale catalog can pair a new schema with an old handler. Refresh them
  together and test edits on an existing session.
- A plugin update can change the SDK used by existing workflows. Version
  the plugin and bundled SDK together. Retain the manual setup for users
  who need to pin a project version.

## Migration Plan

Retain existing workflow sources and explicit disablement. Document how to
switch from a linked SDK or manual server without modifying project files
automatically. Reverting to the earlier plugin restores the linked setup.

In an isolated profile, removing the 0.1.0 checkout registration and
installing the 0.2.0 archive returned `BUG-42` from the starter. The only
project file was the starter. The archived `add-codex-plugin` change
supplies the baseline in the main specs.
