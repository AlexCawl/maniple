# workflow-tools Specification

## Purpose

Let a coding agent start local workflows through MCP and check their progress independently.

## Requirements

### Requirement: Workflow discovery
Maniple SHALL expose each discovered workflow as a distinct MCP tool with its declared name, description, and input schema.

#### Scenario: Two workflows in one project
- **WHEN** a client lists tools for a project containing two valid workflows with distinct names
- **THEN** the same MCP server lists both workflows with their respective schemas

#### Scenario: Discovery at startup
- **WHEN** the server starts in a trusted project
- **THEN** it loads the default workflow exports from direct TypeScript source files in `.agents/workflows/` in filename order
- **AND** listing tools preserves input types and defaults without invoking workflow bodies

#### Scenario: No workflows
- **WHEN** the workflow directory is absent or empty
- **THEN** the server lists only built-in run management tools

#### Scenario: Invalid catalog
- **WHEN** a module fails to load, has an invalid default export, or lacks a JSON-compatible object input schema
- **THEN** the server reports the error and stops before publishing any tools

#### Scenario: Conflicting names
- **WHEN** two files declare the same tool name
- **THEN** startup fails with the duplicate name and both file paths

#### Scenario: Reserved names
- **WHEN** a workflow declares `maniple_get_run` or `maniple_cancel_run`
- **THEN** startup fails with the reserved name

### Requirement: Background runs
Each workflow tool call SHALL return a unique `runId` immediately. `maniple_get_run` SHALL return the current state by ID for the lifetime of the server process.

#### Scenario: Pending run
- **WHEN** a workflow waits for an external event
- **THEN** the client can retrieve `running` by ID before the event occurs

#### Scenario: Concurrent runs
- **WHEN** two invocations of the same workflow finish in reverse order
- **THEN** repeated lookups of each ID return `completed` and that run's JSON result

#### Scenario: Validated agent reply
- **WHEN** a workflow returns a structured Codex reply that passes its output schema
- **THEN** lookup returns the parsed JSON value as the completed result

#### Scenario: Workflow failure
- **WHEN** input validation fails, the workflow throws, or its result is not a JSON value
- **THEN** lookup succeeds with `failed` and the run's error message

#### Scenario: Invalid run ID
- **WHEN** a lookup or cancellation request omits the ID or names an unknown run
- **THEN** the tool returns an error

### Requirement: Run cancellation
`maniple_cancel_run` SHALL return `cancelling` immediately for an active run and affect only that run. Lookup SHALL report `cancelled` once the workflow has settled, its commands have stopped and its sessions have closed.

#### Scenario: Concurrent runs
- **WHEN** the caller cancels one of two runs with active commands and agent turns
- **THEN** Maniple interrupts all active commands and turns of the selected run
- **AND** the other run can finish normally

#### Scenario: Cancellation during an agent turn
- **WHEN** an agent replies successfully after cancellation was accepted
- **THEN** the late reply cannot resume the workflow or replace its cancelled outcome

#### Scenario: Repeated cancellation
- **WHEN** the caller cancels a cancelling or finished run
- **THEN** the tool returns the current state without repeating interruption or changing the outcome
