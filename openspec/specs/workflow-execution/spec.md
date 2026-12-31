# workflow-execution Specification

## Purpose

Let developers use ordinary TypeScript to coordinate local commands, agents, and other workflows.

## Requirements

### Requirement: Callable workflows
The SDK SHALL return a callable workflow with read-only `meta.name`, `meta.description`, and `meta.input`. Calls SHALL return a promise whose result type is inferred from the handler.

#### Scenario: Nested call
- **WHEN** an asynchronous workflow awaits a workflow with a synchronous handler
- **THEN** it receives the inner handler's result through an ordinary function call
- **AND** the inner handler is not exposed as a public `run` method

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
