## MODIFIED Requirements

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
