# Codex plugin

## MODIFIED Requirements

### Requirement: Workflow authoring
One marketplace installation SHALL provide the `workflow-authoring` skill, its runnable TypeScript starter and everything needed to check and run that starter on a supported Codex host. Users SHALL NOT need a Maniple checkout, build, dependency installation or initialization command.

#### Scenario: Install the plugin
- **WHEN** a user installs Maniple in a clean Codex profile and opens a trusted project without a package manifest or dependencies
- **THEN** Codex lists the authoring skill and the user can ask it to create a workflow in `.agents/workflows/`
- **AND** the skill can check its `"maniple"` imports and report type errors without running the workflow
- **AND** setup creates no project files beyond the requested workflow sources

### Requirement: Project activation
The plugin SHALL automatically expose only the current trusted project's workflows. It SHALL preserve read-only Codex threads with approval policy `never` and respect explicit disablement.

#### Scenario: Run the starter in a trusted project
- **WHEN** a trusted project contains the starter and has no Maniple dependency or project MCP configuration
- **THEN** Codex exposes the starter's typed tool, `maniple_get_run` and `maniple_cancel_run`
- **AND** the caller can start the starter and retrieve its result on the same connection
- **AND** opening a second trusted project uses its own catalog without another installation or configuration step

#### Scenario: Untrusted, unknown or disabled project
- **WHEN** project identity or trust cannot be confirmed, or the plugin server is explicitly disabled
- **THEN** the plugin imports no project code and exposes no project workflows

## ADDED Requirements

### Requirement: Bundled SDK
Plugin workflows SHALL resolve `"maniple"` to the SDK used by the running plugin, independent of the project's dependencies.

#### Scenario: Conflicting local package
- **WHEN** a workflow and its local helper import `"maniple"` in a project containing another version
- **THEN** both use the bundled SDK and share the active run context
- **AND** other imports retain their usual resolution

### Requirement: Workflow catalog refresh
Authors SHALL be able to use newly created or edited workflows without reinstalling the plugin or changing project configuration.

#### Scenario: First workflow in an empty project
- **WHEN** the skill creates the first workflow or changes its input schema in a trusted project
- **THEN** after the supported refresh, Codex lists the current tool and schema and can invoke the updated implementation
- **AND** if a reconnect is necessary the skill explains it before disrupting active runs
