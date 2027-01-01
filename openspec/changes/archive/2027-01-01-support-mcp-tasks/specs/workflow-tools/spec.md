## MODIFIED Requirements

### Requirement: Direct workflow calls
For calls without the negotiated Tasks extension, Maniple SHALL return the final JSON result through `tools/call` as structured content and matching JSON text. Objects pass through. Other values use a `result` field, with a missing return mapped to null.

#### Scenario: Concurrent responses
- **WHEN** two direct calls finish in reverse order
- **THEN** each caller receives its own result without polling or a separate result tool

#### Scenario: Workflow failure
- **WHEN** validation, execution, timeout, cleanup or JSON conversion fails
- **THEN** the call returns a tool error with the failure message
- **AND** if disposal suppresses an earlier error, the earlier message appears first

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

## ADDED Requirements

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
