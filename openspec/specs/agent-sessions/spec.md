# agent-sessions Specification

## Purpose

Let workflows run independent agents and preserve context across selected calls.

## Requirements

### Requirement: Fresh conversations
Each `agent()` call and each new `session()` SHALL start without the conversation history of the caller or other agents. A one-shot call SHALL close its session on success or failure.

#### Scenario: Independent review
- **WHEN** a developer session is followed by two one-shot reviews
- **THEN** each reviewer starts a separate conversation with no prior turns
- **AND** both can inspect the same project files

### Requirement: Explicit session reuse
A session SHALL retain its own turns until closed and allow only one active `run()` at a time.

#### Scenario: Two turns in one session
- **WHEN** a workflow sends a marker and then asks for it in the same session
- **THEN** the agent can return the marker without the workflow resending it

#### Scenario: Overlapping turns
- **WHEN** a workflow starts a second turn on a busy session
- **THEN** the second call fails without interrupting the first turn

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

### Requirement: Codex session startup
The Codex adapter SHALL share one live local App Server per project runtime, start it on demand, and open a fresh ephemeral thread for each session.

#### Scenario: Concurrent first sessions
- **WHEN** two sessions open concurrently in the same project runtime
- **THEN** both wait for the same initialization to finish
- **AND** each receives its own empty thread in the project directory

#### Scenario: Fresh session after disconnection
- **WHEN** a new session opens after the server exits or fails to initialize
- **THEN** it starts a replacement server shared by concurrent new sessions
- **AND** earlier conversations stay disconnected and their prompts are never replayed

### Requirement: Codex turn results
The adapter SHALL return only the final reply for the requested thread and turn after successful completion. A failed, interrupted, or unanswered turn SHALL reject the call.

#### Scenario: Interleaved turns
- **WHEN** two sessions receive interleaved messages and finish in reverse order
- **THEN** each call receives its own final reply without progress messages or replies from earlier turns

#### Scenario: Failure after a reply
- **WHEN** Codex emits an answer and then reports that the turn failed
- **THEN** the call rejects with the reported error

### Requirement: Codex turn interruption
The adapter SHALL target only the active turn of the selected session. An interrupted turn SHALL reject with `AbortError` and leave the session reusable.

#### Scenario: Interruption during startup
- **WHEN** the adapter receives repeated interruption requests before Codex assigns the turn ID
- **THEN** it sends one interrupt for that ID if the turn is still active

#### Scenario: Normal completion during interruption
- **WHEN** Codex acknowledges an interrupt but reports successful completion
- **THEN** the caller receives the final reply

### Requirement: Codex resource cleanup
The adapter SHALL unsubscribe once when a session closes on a live server. Server exit SHALL reject pending calls and allow local cleanup.

#### Scenario: Server exit with concurrent calls
- **WHEN** the server exits while one turn is running and another is starting
- **THEN** both calls reject and closing either session preserves the original error

#### Scenario: Rejected thread
- **WHEN** Codex returns a thread ID but the new thread fails validation
- **THEN** the adapter unsubscribes once without sending a prompt

### Requirement: Codex approval requests
For `agent()` and `session.run()`, the adapter SHALL forward a concrete Codex command approval to the calling client as a confirmation form when available. It SHALL grant only a one-time acceptance for the matching live request.

#### Scenario: Command needs approval
- **WHEN** Codex requests command approval for an active turn
- **THEN** the form shows the command, working directory and any supplied reason
- **AND** an explicit `accept` approves only that request in that thread and turn

#### Scenario: No approval
- **WHEN** the caller declines or cancels the form, the answer is invalid, context is missing or forms are unavailable
- **THEN** the adapter declines the command and continues waiting for the active turn's outcome

#### Scenario: Stale answer
- **WHEN** the request, turn or workflow ends before the answer arrives
- **THEN** the answer cannot approve any command or resume the ended work

#### Scenario: Unsupported approval
- **WHEN** Codex requests a file change, additional permissions or a lasting policy change
- **THEN** the adapter grants none of them

### Requirement: Agent error reporting
A one-shot call SHALL preserve its original error if cleanup also fails.

#### Scenario: Call and cleanup fail
- **WHEN** session startup or the turn fails and releasing the thread also fails
- **THEN** the caller receives the original failure

#### Scenario: Only cleanup fails
- **WHEN** the turn succeeds but closing its session fails
- **THEN** the caller receives the close failure
