## MODIFIED Requirements

### Requirement: Session cleanup
Explicit `close()`, disposal through `await using`, and the end of a run SHALL close a session at most once. Closing SHALL reject new turns immediately and wait for an active turn to settle.

#### Scenario: Closed session
- **WHEN** a workflow closes a session and calls it again
- **THEN** the call fails without starting a new conversation
- **AND** a repeated close succeeds

#### Scenario: Workflow failure
- **WHEN** a workflow fails with an open session
- **THEN** the runtime closes the session before reporting the failure

#### Scenario: Pending close
- **WHEN** a workflow returns while a session is still closing
- **THEN** normal completion waits for the same close operation

### Requirement: Local Codex configuration
The Codex integration SHALL use the local sign-in and project configuration without overriding the sandbox or approval policy.

#### Scenario: Existing ChatGPT login
- **WHEN** a signed-in user runs a workflow in a trusted project with project instructions
- **THEN** Codex receives those instructions and can complete a turn without a separate API key

#### Scenario: Local permissions
- **WHEN** a workflow calls `agent()` or `session()` through either MCP launch mode
- **THEN** the adapter omits both `sandbox` and `approvalPolicy` from the thread request

### Requirement: Codex resource cleanup
The adapter SHALL unsubscribe once when a session closes on a live server. Server exit SHALL reject pending calls and allow local cleanup.

#### Scenario: Server exit with concurrent calls
- **WHEN** the server exits while one turn is running and another is starting
- **THEN** both calls reject and closing either session preserves the original error

#### Scenario: Rejected thread
- **WHEN** Codex returns a thread ID but the new thread fails validation
- **THEN** the adapter unsubscribes once without sending a prompt
