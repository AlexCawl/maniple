# workflow-execution Specification

## Purpose

Let developers use ordinary TypeScript to coordinate local commands, agents, and other workflows.

## Requirements

### Requirement: Callable workflows
The SDK SHALL return a callable workflow with read-only `meta.name`, `meta.description`, `meta.input` and the optional `meta.output` schema. Calls SHALL return a promise of the schema's parsed output type when declared. Otherwise the result type SHALL be inferred from the handler.

#### Scenario: Nested call
- **WHEN** an asynchronous workflow awaits a workflow with a synchronous handler
- **THEN** it receives the inner handler's result through an ordinary function call
- **AND** the inner handler is not exposed as a public `run` method

#### Scenario: Declared result type
- **WHEN** an output schema accepts a string and produces a number
- **THEN** the handler can return a string or a promise of a string and the caller receives a promise of a number
- **AND** the type checker rejects a handler returning a boolean

### Requirement: Typed workflow inputs
Maniple SHALL infer the caller's input type from the schema and pass only the validated, parsed value to the handler, including on nested calls.

#### Scenario: Input with a default
- **WHEN** a caller omits a boolean field with a default of `false`
- **THEN** the call type-checks and the handler receives `false` as a boolean

#### Scenario: Missing required input
- **WHEN** a caller omits a required field
- **THEN** the caller receives a validation error and the workflow body does not run

### Requirement: Command results guide execution
`exec(command, args?)` SHALL pass arguments literally and run in the project directory, defaulting to the current working directory outside a run. It SHALL resolve with only `exitCode`, `stdout`, and `stderr`, using `null` for signal termination.

#### Scenario: Failed tests
- **WHEN** a test command exits with code 1
- **THEN** the workflow receives code 1 and can pass both output streams to a repair workflow and await its result

#### Scenario: Command cannot start
- **WHEN** the executable is missing or cannot be started
- **THEN** the call rejects with the launch error

#### Scenario: Run cancellation
- **WHEN** the run is cancelled during a command
- **THEN** the command is interrupted and the call rejects with `AbortError`

### Requirement: Cancellation across workflow steps
Once cancellation is requested, Maniple SHALL prevent new commands, sessions, agent turns and nested workflow bodies from starting in that run.

#### Scenario: Cancellation during input parsing
- **WHEN** asynchronous validation completes after cancellation
- **THEN** the workflow handler does not start

#### Scenario: A workflow catches an interruption
- **WHEN** a workflow catches `AbortError` and tries to start a new command, session, turn or nested workflow
- **THEN** the operation rejects with `AbortError` before starting work

### Requirement: Structured agent responses
`agent()` and `session.run()` SHALL return text for a string prompt. For `{ prompt, output }`, they SHALL parse the final reply as JSON, validate it against that turn's Zod schema, and return the inferred parsed value.

#### Scenario: Malformed review
- **WHEN** a review omits a required approval decision
- **THEN** the workflow receives a validation error before it can use the response as a decision

### Requirement: Run lifetime
A run SHALL stop accepting SDK work when its root handler settles. An uncaught failure SHALL interrupt outstanding commands and turns in that run. Subject to existing deadlines, completion SHALL wait for managed work and session cleanup.

#### Scenario: Parallel failure
- **WHEN** a workflow fails while another branch is running an agent or command
- **THEN** the sibling is interrupted and its resources are released before the failure is reported
- **AND** other runs remain active

#### Scenario: Late continuation
- **WHEN** a continuation attempts to start a command, agent, session, turn or nested workflow after its run ends
- **THEN** the operation rejects before starting any work

### Requirement: Workflow progress
The SDK SHALL export `progress(update: { progress: number, total?: number, message?: string }): Promise<void>`. Both numbers MUST be finite when supplied. The workflow author supplies no protocol token.

#### Scenario: Nested progress
- **WHEN** a nested workflow awaits `progress({ progress: 2, total: 5, message: "Testing" })` while another run is active
- **THEN** only the containing run's caller receives the update

#### Scenario: No receiver
- **WHEN** a workflow awaits `progress({ progress: 1 })` without a progress receiver
- **THEN** the promise resolves with no notification and execution continues

#### Scenario: Invalid progress
- **WHEN** a value is non-finite or the progress value fails to increase for the same active request token
- **THEN** the call rejects without sending an invalid update

### Requirement: Workflow elicitation
The SDK SHALL export `elicit({ message, requestedSchema })` for MCP forms. It SHALL return a promise of a result discriminated by `action`. Only `accept` SHALL include `content` with the parsed output type of the supplied Zod object schema.

#### Scenario: Accepted choice
- **WHEN** the caller accepts a form with a field constrained to a set of IDs
- **THEN** the workflow receives `{ action: "accept", content }` with the validated ID and its inferred type

#### Scenario: Confirmation
- **WHEN** the caller accepts a form defined with `z.object({})`
- **THEN** the workflow receives `{ action: "accept", content: {} }` without a separate approval field

#### Scenario: No acceptance
- **WHEN** the caller declines or dismisses the form
- **THEN** the workflow receives `{ action: "decline" }` or `{ action: "cancel" }` respectively and can decide how to continue

#### Scenario: Unavailable or invalid input
- **WHEN** the caller lacks form support, the schema cannot be represented as an MCP form or accepted content fails validation
- **THEN** `elicit()` rejects with the corresponding error and supplies no decision

### Requirement: Interaction lifetime
Progress and elicitation SHALL follow the enclosing workflow's cancellation, deadline and run lifetime, including in nested calls. Maniple SHALL use only the workflow's existing `timeoutMs` deadline for form waits.

#### Scenario: No workflow deadline
- **WHEN** a workflow awaits input without an applicable `timeoutMs` and the connection stays open
- **THEN** elapsed time alone does not end the wait or invalidate the pending answer

#### Scenario: Interrupted question
- **WHEN** a run is cancelled or its workflow deadline expires while awaiting input
- **THEN** the wait rejects with `AbortError` or `TimeoutError` respectively and a late answer cannot restart work

#### Scenario: Answer within the deadline
- **WHEN** the user answers a form before the workflow deadline
- **THEN** execution continues with the remaining time on the original deadline

### Requirement: Workflow output validation
A workflow with `output` SHALL parse its resolved handler result exactly once per invocation before returning it, including on nested calls. Output validation SHALL respect the invocation's existing deadline and cancellation.

#### Scenario: Parsed nested result
- **WHEN** a nested workflow returns a value with a missing defaulted field
- **THEN** the parent receives the parsed value with the default applied

#### Scenario: Invalid output
- **WHEN** the handler result fails output validation
- **THEN** the call rejects with the validation error and the caller receives no unvalidated result

#### Scenario: Interrupted validation
- **WHEN** the workflow times out or is cancelled during asynchronous output validation
- **THEN** the call ends with the corresponding interruption and discards any late result

### Requirement: URL elicitation
The SDK SHALL accept `elicit({ message, url })` as an alternative to a form. It SHALL return only an `action` of `accept`, `decline` or `cancel`. Acceptance expresses consent to visit the URL. The workflow remains responsible for verifying any external result.

#### Scenario: Consent
- **WHEN** a user accepts a URL request before the external step finishes
- **THEN** the workflow receives `{ action: "accept" }` without credentials, form content or a completion claim

#### Scenario: Refusal or dismissal
- **WHEN** a user declines or dismisses the request
- **THEN** the workflow can continue with the corresponding `decline` or `cancel` action

#### Scenario: Invalid request
- **WHEN** a request combines a URL and a form, includes URL credentials or uses an invalid address
- **THEN** the call rejects before prompting the user

#### Scenario: Mixed questions
- **WHEN** a workflow issues a URL request and a form concurrently
- **THEN** the caller sees one question at a time and each answer retains the result type of its request
