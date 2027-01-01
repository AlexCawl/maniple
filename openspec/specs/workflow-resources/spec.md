# workflow-resources Specification

## Purpose

Let MCP clients read the installed SDK guide and inspect a visible workflow without invoking it.

## Requirements

### Requirement: SDK guide
Both manual and plugin servers SHALL advertise MCP resources and serve `maniple://docs/sdk` as Markdown with API documentation and examples for the running SDK.

#### Scenario: No workflows or authoring skill
- **WHEN** a client without the skill connects to a running server with no visible workflows
- **THEN** `resources/list` contains only `maniple://docs/sdk`
- **AND** `resources/read` returns the guide and examples offline

### Requirement: Workflow source and documentation
For each visible workflow, Maniple SHALL list and serve its TypeScript entry file at `maniple://workflows/{name}/source`. It SHALL also list and serve `maniple://workflows/{name}/docs` exactly when replacing the entry file's `.ts` extension with `.md` identifies a regular sibling file. Both URIs SHALL use the declared workflow name. Listing and reading SHALL NOT run workflows.

#### Scenario: Declared name differs from the filename
- **GIVEN** `code-review.ts` declares `review` and has a sibling `code-review.md`
- **WHEN** the client lists and reads the workflow resources
- **THEN** `maniple://workflows/review/source` returns the contents of `code-review.ts` and `maniple://workflows/review/docs` returns the contents of `code-review.md`

#### Scenario: Project override has no documentation
- **WHEN** a project workflow without a sibling Markdown file overrides a documented user workflow
- **THEN** only the project source is available for that name
- **AND** removing the override restores the user source and documentation on refresh

### Requirement: Resource access
Maniple SHALL serve only published URIs. An unlisted URI SHALL fail with a resource-not-found error (`-32602`) without disclosing file contents.

#### Scenario: Unpublished files
- **WHEN** a client requests a missing document, a symbolic link, a helper or a path outside the catalog
- **THEN** the URI is absent from the list and the read fails

#### Scenario: Project trust is lost
- **WHEN** the plugin cannot confirm trust at startup or refresh
- **THEN** the server lists only the SDK guide
- **AND** direct reads of previously listed project and user workflow URIs fail

### Requirement: Live resource catalog
The server SHALL refresh resources with the tool catalog and advertise `resources.listChanged`. When the published resource list changes, it SHALL send `notifications/resources/list_changed` to legacy clients and to modern clients listening for `resourcesListChanged`.

#### Scenario: Documentation changes independently
- **WHEN** an author adds or removes a companion Markdown file
- **THEN** the resource list changes on the open connection and eligible clients receive a resource list notification
- **AND** the tool list stays unchanged

#### Scenario: Content changes under a stable URI
- **WHEN** a successful refresh changes only source or documentation text
- **THEN** a fresh read returns the new text without a list change notification

#### Scenario: Failed refresh in a trusted project
- **WHEN** an invalid edit prevents the replacement catalog from loading
- **THEN** listings and reads retain the last successfully published source and documentation for the active tools
