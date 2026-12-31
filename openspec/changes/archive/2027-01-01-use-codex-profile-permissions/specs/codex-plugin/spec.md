## MODIFIED Requirements

### Requirement: Project activation
The plugin SHALL automatically expose only the current trusted project's workflows. It SHALL respect explicit disablement and use the local Codex sandbox and approval policy.

#### Scenario: Run the starter in a trusted project
- **WHEN** a trusted project contains the starter and has no Maniple dependency or project MCP configuration
- **THEN** Codex exposes the starter's typed tool, `maniple_get_run` and `maniple_cancel_run`
- **AND** the caller can start the starter and retrieve its result on the same connection
- **AND** opening a second trusted project uses its own catalog without another installation or configuration step

#### Scenario: Untrusted, unknown or disabled project
- **WHEN** project identity or trust cannot be confirmed, or the plugin server is explicitly disabled
- **THEN** the plugin imports no project code and exposes no project workflows

#### Scenario: Plugin agents use project defaults
- **WHEN** a trusted project calls `agent()` or `session()` through the plugin
- **THEN** Codex selects the sandbox and approval policy from its local configuration
