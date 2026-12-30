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

### Requirement: Background timeout reporting
An unhandled timeout SHALL produce a stable `failed` result identifying the operation and timeout duration. Manual cancellation SHALL remain distinct.

#### Scenario: Failure after expiry
- **WHEN** the client looks up a timed-out run and subsequently tries to cancel it
- **THEN** both calls return the same failure

#### Scenario: Earlier cancellation
- **WHEN** cancellation is accepted before the deadline
- **THEN** the final state is `cancelled` even if cleanup outlasts the timeout
