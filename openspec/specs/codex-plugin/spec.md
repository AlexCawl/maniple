# codex-plugin Specification

## Purpose

Let Codex authors create local Maniple workflows and use their project's MCP tools.

## Requirements

### Requirement: Workflow authoring
The local marketplace SHALL provide a Maniple plugin with one `workflow-authoring` skill for creating, editing and checking workflows with the public SDK.

#### Scenario: Install the plugin
- **WHEN** a user installs the plugin in a clean Codex profile
- **THEN** Codex lists the authoring skill with a runnable TypeScript starter
- **AND** the plugin leaves its MCP server disabled until explicitly enabled

### Requirement: Project activation
The plugin SHALL use the enabled project's Maniple installation and workflow directory, with read-only Codex threads and no approval prompts for those threads.

#### Scenario: Run the starter in a trusted project
- **WHEN** a user enables the plugin server at a trusted project root with the built SDK linked and the starter installed
- **THEN** Codex exposes the starter's typed tool, `maniple_get_run` and `maniple_cancel_run`
- **AND** the caller can start the starter and retrieve its result on the same connection
- **AND** the server stays disabled in a separate project without that setting
