## MODIFIED Requirements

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
- **THEN** the server lists no tools

#### Scenario: Invalid catalog
- **WHEN** a module fails to load, has an invalid default export, or lacks a JSON-compatible object input schema
- **THEN** the server reports the error and stops before publishing any tools

#### Scenario: Conflicting names
- **WHEN** two files declare the same tool name
- **THEN** startup fails with the duplicate name and both file paths

#### Scenario: Reserved names
- **WHEN** a workflow declares `maniple_get_run` or `maniple_cancel_run`
- **THEN** the name is available like any other workflow name

### Requirement: Run cancellation
MCP cancellation SHALL interrupt the selected request's commands and agent turns. It SHALL prevent further SDK work and late success for that request.

#### Scenario: Concurrent runs
- **WHEN** a client cancels one pending tool call
- **THEN** its resources are released and other calls can complete normally

#### Scenario: Cancellation during an agent turn
- **WHEN** a turn replies after its request was cancelled
- **THEN** the reply cannot resume that workflow

#### Scenario: Stalled user code
- **WHEN** a client cancels while a handler or output validator awaits an unresolved promise
- **THEN** Maniple begins releasing the run's sessions without waiting for that promise

#### Scenario: Repeated cancellation
- **WHEN** a client cancels the same request twice
- **THEN** the adapter receives at most one interruption for the active turn

## ADDED Requirements

### Requirement: Direct workflow calls
A tool call SHALL return the workflow's JSON result in structured content and matching JSON text. Objects pass through. Other values use a `result` field, with a missing return mapped to null.

#### Scenario: Concurrent responses
- **WHEN** two calls finish in reverse order
- **THEN** each caller receives its own result on the original request

#### Scenario: Workflow failure
- **WHEN** validation, execution, timeout, cleanup or JSON conversion fails
- **THEN** the call returns a tool error with the failure message
- **AND** if disposal suppresses an earlier error, the earlier message appears first

## REMOVED Requirements

### Requirement: Background runs
**Reason**: A pending request can deliver its own result.
**Migration**: Await the workflow tool and use MCP request cancellation. Remove all polling.
