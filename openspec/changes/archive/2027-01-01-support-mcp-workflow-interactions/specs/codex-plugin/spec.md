## MODIFIED Requirements

### Requirement: Workflow authoring
One marketplace installation SHALL supply the `workflow-authoring` skill, its runnable TypeScript starter and checker without a checkout, build, dependency installation or setup command.

#### Scenario: Install the plugin
- **WHEN** a user opens a clean trusted project with the plugin
- **THEN** the skill can create a project workflow in `.agents/maniple/` or a user workflow in `~/.agents/maniple/`
- **AND** it can check `"maniple"` imports and report type errors in either location without running the workflow
- **AND** setup creates no other project files

### Requirement: Project activation
The plugin SHALL automatically expose workflows from the current trusted project and the user's catalog. It SHALL respect explicit disablement and use the local Codex sandbox and approval policy.

#### Scenario: Run the starter in a trusted project
- **WHEN** a trusted project contains only the starter, with no local dependency or MCP configuration and no user workflows
- **THEN** the plugin exposes only the starter's typed tool and Codex receives the result through that call

#### Scenario: Multiple projects
- **WHEN** the same user opens two trusted projects
- **THEN** both can run the user's workflows in their own working directories without additional setup
- **AND** neither loads the other project's workflows

#### Scenario: Untrusted, unknown or disabled project
- **WHEN** project identity or trust cannot be confirmed at startup or refresh, or the plugin server is explicitly disabled
- **THEN** the plugin imports neither source and exposes no workflows

#### Scenario: Plugin agents use project defaults
- **WHEN** a trusted project calls `agent()` or `session()` through the plugin
- **THEN** Codex selects the sandbox and approval policy from its local configuration

### Requirement: Workflow catalog refresh
Authors SHALL be able to use new or edited workflows without reinstalling the plugin or changing project configuration.

#### Scenario: First workflow in an empty project
- **WHEN** the skill creates the first workflow or changes its input schema in a trusted project
- **THEN** after refresh, Codex can list the current tool and schema and invoke the updated implementation

#### Scenario: Client retains an older tool list
- **WHEN** the current chat does not refresh its tools after a catalog change
- **THEN** the skill explains how to refresh the list or reconnect after active runs finish
- **AND** the plugin neither reconnects automatically nor changes client settings
