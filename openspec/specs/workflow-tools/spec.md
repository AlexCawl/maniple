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
For calls without the negotiated Tasks extension, Maniple SHALL return the final JSON result through `tools/call` as structured content and matching JSON text. Objects pass through. Other values use a `result` field, with a missing return mapped to null.

#### Scenario: Concurrent responses
- **WHEN** two direct calls finish in reverse order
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
Maniple SHALL send `notifications/progress` only for an active direct request that supplied a `progressToken`. For tasks it SHALL expose the latest progress value, optional total and message as `statusMessage` through `tasks/get`.

#### Scenario: Token supplied
- **WHEN** a workflow reports progress on a direct request with a string or numeric token, including zero
- **THEN** the notification carries that exact token and the supplied progress, total and message fields
- **AND** omitted optional fields stay absent

#### Scenario: Request changes
- **WHEN** a form ends one request and the workflow continues on another
- **THEN** no progress is sent between requests and subsequent updates use only the current request's token, if supplied

#### Scenario: Task progress
- **WHEN** a workflow running as a task reports step 2 of 5 with the message "Testing" without a progress token
- **THEN** the next poll shows 2, 5 and "Testing" in that task's status message

### Requirement: Elicitation across requests
Maniple SHALL request forms only from clients that advertise form support. Each answer SHALL reach only the originating question in the same execution. Direct calls SHALL continue through `tools/call` even if a retry declares Tasks.

#### Scenario: Repeated input
- **WHEN** a direct workflow runs a command and asks two questions through successive `input_required` responses
- **THEN** the caller can answer both by retrying `tools/call` with the returned `requestState` and corresponding `inputResponses`
- **AND** the workflow input is parsed once, the command runs once and the caller receives the final result

#### Scenario: Identical concurrent calls
- **WHEN** concurrent calls with the same name and arguments receive answers in reverse order
- **THEN** each run receives only its own answer

#### Scenario: Invalid continuation
- **WHEN** a `tools/call` reply uses forged, consumed or unrelated state, refers to a closed question, changes the tool or arguments, or supplies answers without state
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

### Requirement: Published workflow output schema
For a workflow with `output`, `tools/list` SHALL advertise an `outputSchema` describing the successful `structuredContent` after parsing and JSON conversion. Workflows without `output` SHALL omit `outputSchema`.

#### Scenario: Object result
- **WHEN** a workflow declares an object result with a defaulted field
- **THEN** the published schema describes the parsed object and the successful response includes that field at the top level

#### Scenario: Non-object result
- **WHEN** a workflow declares an array, scalar or null result
- **THEN** the schema describes an object with a required `result` field of that type and both returned representations match it

#### Scenario: Failed validation
- **WHEN** a workflow returns a value that violates its declared schema
- **THEN** the caller receives a tool error without a successful payload

#### Scenario: Unrepresentable schema
- **WHEN** discovery cannot represent the public output shape as JSON Schema
- **THEN** startup identifies the invalid workflow and fails, or a live refresh reports the error and retains the last valid catalog

### Requirement: Workflow tool annotations
A workflow SHALL accept an optional nonblank `title` and optional `annotations` with boolean `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. Read-only workflow metadata and `tools/list` SHALL preserve the supplied fields, including explicit false values. Maniple SHALL keep tool identity, execution and approvals independent of these hints.

#### Scenario: Partial metadata
- **WHEN** a workflow declares a title and only `openWorldHint` set to false
- **THEN** the tool lists that title and that single hint and remains callable by its original name
- **AND** a workflow without either field lists neither

#### Scenario: Metadata edit
- **WHEN** a visible workflow changes only its title or a hint
- **THEN** a fresh list reflects the change and eligible clients receive a tool list change notification

#### Scenario: Invalid edit
- **WHEN** an edit supplies a blank title, an unknown hint or a non-boolean hint
- **THEN** discovery reports the invalid field and keeps the last valid catalog on refresh

#### Scenario: Command approval
- **WHEN** an agent in a workflow marked read-only requests command approval
- **THEN** the normal one-time confirmation rules still apply

### Requirement: URL questions across requests
Maniple SHALL send URL questions only to clients declaring URL elicitation support. Each answer SHALL resume only its originating execution, under the original workflow deadline. Maniple SHALL leave opening the URL to the client.

#### Scenario: Unsupported mode
- **WHEN** a client with only form support receives a call that needs URL elicitation
- **THEN** the URL request rejects without presenting a fallback form or opening the URL

#### Scenario: Mixed rounds
- **WHEN** a workflow runs a command, asks a URL question and then requests a form
- **THEN** the client receives the URL and message followed by the form on the same logical call
- **AND** the command runs once and neither answer can satisfy the other question

#### Scenario: Interrupted or stale request
- **WHEN** the run times out, is cancelled or disconnects while awaiting a URL decision
- **THEN** the pending question closes and a later reply cannot resume the workflow

### Requirement: Workflow selection and authoring instructions
Maniple SHALL publish the following MCP `instructions` as a single line of at most 250 characters in both launch modes.

> Before each task, check for a matching Maniple workflow even if not requested. Run it only if all actions are in scope. To create, edit, or debug workflows, use the workflow-authoring skill. If unavailable, read the MCP resource maniple://docs/sdk

#### Scenario: Server discovery
- **WHEN** a client uses `server/discover` or legacy `initialize`, including with an empty workflow catalog
- **THEN** the response includes the same instructions before any tool call or resource read
- **AND** discovery does not start a workflow or grant permission to run one

### Requirement: Task negotiation
Both launch modes SHALL advertise `io.modelcontextprotocol/tasks` through `server/discover` on MCP `2026-07-28`. Maniple SHALL return a task for every fresh call to a known workflow on that revision if and only if the request declares the extension. Both modes SHALL expose the same tool names and schemas.

#### Scenario: Different capabilities on one connection
- **WHEN** two fresh calls target the same workflow and only the first declares the extension
- **THEN** the first returns `resultType: "task"` with a unique, immediately usable `taskId` without waiting for completion
- **AND** the second uses the direct response path

#### Scenario: Legacy client
- **WHEN** a client uses a legacy MCP revision
- **THEN** the server omits the Tasks extension and workflow calls remain direct

#### Scenario: Task creation fails
- **WHEN** the server cannot create a requested task
- **THEN** the call reports the failure without starting the workflow or retrying it directly

### Requirement: Task results
Maniple SHALL run each accepted invocation once. A completed task SHALL expose the same tool result through `tasks/get` as a direct call, including structured content, matching text and error handling. Any declared output schema SHALL apply to the final successful payload.

#### Scenario: Repeated reads
- **WHEN** the client polls an accepted task before and after the workflow completes, even after a catalog reload
- **THEN** all reads refer to the original execution and repeated reads of its result repeat no side effects

#### Scenario: Workflow failure after acceptance
- **WHEN** validation, execution, timeout, cleanup or JSON conversion fails
- **THEN** the task reaches `completed` with `result.isError: true` and the same error message as a direct call

### Requirement: Task input
Maniple SHALL expose pending questions through `tasks/get` with status `input_required` and accept answers through `tasks/update` by task ID and question key. The creating request's form and URL capabilities, answer validation and one-time command approval rules SHALL apply.

#### Scenario: Successive questions
- **WHEN** a task runs a command, asks a URL question and then requests a form
- **THEN** answering each question once continues the same workflow without another `tools/call`
- **AND** the command runs once and dismissing a question returns `cancel` to the workflow

#### Scenario: Stale or unrelated answer
- **WHEN** an answer targets an expired, consumed or unrelated question
- **THEN** it cannot resume work, approve a command or answer a later question

### Requirement: Task cancellation and lifetime
An accepted task SHALL outlive its initial request and individual polls. Maniple SHALL stop its commands, agent turns and input waits on `tasks/cancel` or stdio disconnect. Closing the connection SHALL discard its task records.

#### Scenario: Independent cancellation
- **WHEN** a client cancels one of two running tasks twice
- **THEN** that task stays `cancelled`, cleanup starts once and no late progress, answer or success can change its outcome
- **AND** the other task can complete normally

#### Scenario: Connection closes
- **WHEN** the connection closes during a task's input wait
- **THEN** the run releases its resources and a new connection cannot read or resume the task
