# codex-plugin Specification

## Purpose

Let Codex authors create local Maniple workflows and use their project's MCP tools.

## Requirements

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

### Requirement: Bundled SDK
Plugin workflows SHALL resolve `"maniple"` to the SDK used by the running plugin, independent of the project's dependencies.

#### Scenario: Conflicting local package
- **WHEN** a workflow and its local helper import `"maniple"` in a project containing another version
- **THEN** both use the bundled SDK and share the active run context
- **AND** other imports retain their usual resolution

### Requirement: Workflow catalog refresh
Authors SHALL be able to use new or edited workflows without reinstalling the plugin or changing project configuration.

#### Scenario: First workflow in an empty project
- **WHEN** the skill creates the first workflow or changes its input schema in a trusted project
- **THEN** after refresh, Codex can list the current tool and schema and invoke the updated implementation

#### Scenario: Client retains an older tool list
- **WHEN** the current chat does not refresh its tools after a catalog change
- **THEN** the skill explains how to refresh the list or reconnect after active runs finish
- **AND** the plugin neither reconnects automatically nor changes client settings

### Requirement: Versioned GitHub releases
GitHub Actions SHALL publish a complete plugin from a matching `v<version>` tag to GitHub Releases without committing build outputs or publishing to an npm registry.

#### Scenario: Publish a verified version
- **WHEN** a maintainer pushes a new version tag that matches the plugin and marketplace and release checks pass
- **THEN** the public release for that tag contains `maniple` and `maniple-<version>.tgz` as assets
- **AND** `maniple` provides npm metadata for that version with the archive's URL on the same release and its SHA-512 integrity value
- **AND** a prerelease version is marked as a prerelease and does not replace the latest stable release

#### Scenario: Reject an invalid or repeated release
- **WHEN** versions disagree, validation or asset upload fails, or the version is already public
- **THEN** no new release becomes public and all previously published assets remain unchanged

### Requirement: Install from a tagged GitHub marketplace
The tagged marketplace SHALL let Codex install the exact plugin version from GitHub Release assets during `codex plugin add` using the npm CLI. No manual download, build, dependency setup or registry account SHALL be required.

#### Scenario: Install once and run offline
- **WHEN** a user registers the release tag in a clean Codex profile and installs Maniple with an empty npm cache
- **THEN** installation retrieves the metadata and the complete plugin archive from that release without fetching packages from npmjs.org
- **AND** the user can check and run the installed starter in a trusted project on first use without network access or npm

#### Scenario: Reject a damaged download
- **WHEN** the archive fails the integrity check in a clean profile
- **THEN** installation fails without activating the plugin or falling back to another source

### Requirement: Select the plugin release at installation
Registering `AlexCawl/maniple` without `--ref` SHALL select the public release marked Latest on GitHub when the user runs `codex plugin add maniple@maniple`. Registering with `--ref v<version>` SHALL select only the named release, including a published prerelease.

#### Scenario: Install the latest stable release
- **GIVEN** a user registered the marketplace without a ref while `v0.2.0` was Latest
- **WHEN** the user installs after `v0.3.0` becomes Latest and a newer `v0.4.0-rc.1` prerelease or draft exists
- **THEN** Codex installs `0.3.0` without requiring another marketplace registration

#### Scenario: Request a specific release
- **GIVEN** `v0.3.0` is Latest
- **WHEN** a user registers with `--ref v0.2.0` or `--ref v0.4.0-rc.1` and installs the plugin
- **THEN** Codex installs the exact requested version even if Latest changes

#### Scenario: Selected release is unavailable
- **WHEN** the requested tag, release metadata or archive is unavailable
- **THEN** registration or installation fails without substituting a different version

### Requirement: Plugin tool timeout
The plugin SHALL configure Codex to allow one hour per MCP tool call.

#### Scenario: Installed plugin
- **WHEN** Codex loads the local or release plugin without a manual server override
- **THEN** the effective Maniple server configuration reports `tool_timeout_sec` of 3600
