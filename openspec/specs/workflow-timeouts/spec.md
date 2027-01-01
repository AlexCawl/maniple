# workflow-timeouts Specification

## Purpose

Let authors bound a workflow or one step while preserving unrelated work.

## Requirements

### Requirement: Optional timeouts
Workflows, commands, agent calls, session opening and session turns SHALL accept an optional `timeoutMs` integer from 1 through 2147483647. Omission SHALL add no time limit.

#### Scenario: Invalid timeout
- **WHEN** an author supplies an invalid timeout
- **THEN** the SDK reports a range error before starting the affected work

### Requirement: Workflow deadline
A workflow deadline SHALL cover input parsing, execution, nested calls and automatic cleanup of the top-level run. Expiry SHALL reject the call with `TimeoutError`, interrupt active SDK work in its scope and prevent further steps in that scope.

#### Scenario: Nested work outlives its parent
- **WHEN** a workflow expires while a nested call has a longer timeout
- **THEN** the parent's timeout wins and the nested call cannot start another command or agent turn

#### Scenario: Stalled handler
- **WHEN** the handler awaits an unresolved promise past its deadline
- **THEN** the caller receives a timeout without waiting for that promise or accepting a late result
- **AND** open sessions begin closing

#### Scenario: Slow cleanup
- **WHEN** the handler returns but session cleanup outlasts the workflow deadline
- **THEN** the caller receives a timeout while cleanup continues

### Requirement: Local operation timeout
An operation timeout SHALL affect only the selected call. A caller that catches `TimeoutError` SHALL be able to continue while its own deadline permits.

#### Scenario: Command expires
- **WHEN** one of two parallel commands times out
- **THEN** its process is stopped and the other command can finish normally

#### Scenario: Agent call or session turn expires
- **WHEN** a timeout occurs during an active turn
- **THEN** the adapter is asked to interrupt that turn once and its late answer is ignored

#### Scenario: Session opens late
- **WHEN** a session becomes available after its opening deadline
- **THEN** it is closed without sending a prompt

### Requirement: Tool timeout reporting
An unhandled workflow or step timeout SHALL produce a tool error naming the operation and timeout duration. Maniple SHALL deliver it through the active direct call or the accepted task's result. Polls and input rounds SHALL preserve the original deadline. Earlier cancellation of the run SHALL take precedence.

#### Scenario: Operation expires
- **WHEN** a directly invoked workflow exceeds its deadline
- **THEN** the caller receives the timeout on the active request even if cleanup is pending

#### Scenario: Task expires while awaiting input
- **WHEN** a workflow running as a task reaches its deadline while the client polls a pending question
- **THEN** `tasks/get` returns the completed task with the timeout tool error even if cleanup is pending
- **AND** a later answer cannot resume the workflow

#### Scenario: Earlier cancellation
- **WHEN** the client cancels a direct call or task before the deadline and cleanup outlasts it
- **THEN** the cancelled outcome remains unchanged
