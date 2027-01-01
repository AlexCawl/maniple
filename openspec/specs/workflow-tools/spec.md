# workflow-tools Specification

## Purpose

Let a coding agent start local workflows through MCP and check their progress independently.

## Requirements

### Requirement: Workflow discovery
Maniple SHALL expose one typed MCP tool per declared workflow name from the project's `.agents/maniple/` and the user's `~/.agents/maniple/`.

#### Scenario: Discovery at startup
- **WHEN** the server starts in a trusted project
- **THEN** it loads the default exports of regular `.ts` files directly in each directory, excluding `.d.ts`, in filename order, project first
- **AND** listing tools preserves names, descriptions, input types and defaults without invoking workflow bodies

#### Scenario: Two workflows in one project
- **WHEN** a project contains two valid workflows with distinct names
- **THEN** the server lists both with their respective schemas

#### Scenario: No workflows
- **WHEN** both directories are absent or empty
- **THEN** the server lists no workflow tools

#### Scenario: Invalid catalog
- **WHEN** a module fails to load, has an invalid default export or lacks a JSON-compatible object input schema
- **THEN** startup reports the error and stops before publishing any tools

#### Scenario: Conflicting names
- **WHEN** two files in one directory declare the same tool name
- **THEN** startup fails with the duplicate name and both file paths

#### Scenario: Project override
- **WHEN** project and user files declare the same name, even under different filenames
- **THEN** listing and calling that name use only the project definition

#### Scenario: Reserved names
- **WHEN** a workflow declares `maniple_get_run` or `maniple_cancel_run`
- **THEN** the name is available like any other workflow name

### Requirement: Direct workflow calls
Each invocation SHALL return its final JSON result through `tools/call` as structured content and matching JSON text. Objects pass through. Other values use a `result` field, with a missing return mapped to null. The server SHALL NOT advertise MCP Tasks.

#### Scenario: Concurrent responses
- **WHEN** two calls finish in reverse order
- **THEN** each caller receives its own result without polling or a separate result tool

#### Scenario: Workflow failure
- **WHEN** validation, execution, timeout, cleanup or JSON conversion fails
- **THEN** the call returns a tool error with the failure message
- **AND** if disposal suppresses an earlier error, the earlier message appears first

### Requirement: Run cancellation
MCP cancellation of an active request SHALL interrupt its run's commands, agent turns and input waits. It SHALL prevent further SDK work, progress and late success for that run.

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

#### Scenario: Disconnect while awaiting input
- **WHEN** the connection closes while a workflow awaits a form answer
- **THEN** Maniple stops the waiting run, releases its resources and rejects late answers

### Requirement: Request progress
Maniple SHALL send `notifications/progress` only for an active request that supplied a `progressToken`.

#### Scenario: Token supplied
- **WHEN** a workflow reports progress on a request with a string or numeric token, including zero
- **THEN** the notification carries that exact token and the supplied progress, total and message fields
- **AND** omitted optional fields stay absent

#### Scenario: Request changes
- **WHEN** a form ends one request and the workflow continues on another
- **THEN** no progress is sent between requests and subsequent updates use only the current request's token, if supplied

### Requirement: Elicitation across requests
Maniple SHALL request forms only from clients that advertise form support. Each answer SHALL reach only the originating question in the same execution.

#### Scenario: Repeated input
- **WHEN** a workflow runs a command and asks two questions through successive `input_required` responses
- **THEN** the caller can answer both by retrying `tools/call` with the returned `requestState` and corresponding `inputResponses`
- **AND** the workflow input is parsed once, the command runs once and the caller receives the final result

#### Scenario: Identical concurrent calls
- **WHEN** concurrent calls with the same name and arguments receive answers in reverse order
- **THEN** each run receives only its own answer

#### Scenario: Invalid continuation
- **WHEN** a reply uses forged, consumed or unrelated state, refers to a closed question, changes the tool or arguments, or supplies answers without state
- **THEN** the server rejects the reply without starting or resuming a workflow

### Requirement: Live tool catalog
The server SHALL advertise `tools.listChanged`, refresh its catalog in place and send `notifications/tools/list_changed` to eligible clients when the visible tool definitions change.

#### Scenario: Published definitions change
- **WHEN** an author creates the first workflow in a missing directory, edits a schema, renames a tool or removes a workflow
- **THEN** after refresh, `tools/list` and new calls use the same updated catalog on the open connection
- **AND** removing a project override reveals the corresponding user workflow

#### Scenario: Notification delivery
- **WHEN** the published tool list changes on a connection that requires subscriptions
- **THEN** only subscriptions requesting tool list changes receive the notification
- **AND** a fresh list is available without subscribing

#### Scenario: Legacy notification delivery
- **WHEN** the published tool list changes on a legacy connection supporting direct notifications
- **THEN** the client receives `notifications/tools/list_changed` without a subscription

#### Scenario: Implementation changes
- **WHEN** a workflow or its local helper changes without changing the tool definition
- **THEN** new calls use the new implementation without a list-change notification
- **AND** existing runs, including those awaiting input, keep their original implementation even if their tool is later removed

#### Scenario: Invalid edit
- **WHEN** a reload fails validation in a trusted project
- **THEN** the server reports the error, keeps the entire last valid catalog and resumes updates after the error is fixed
