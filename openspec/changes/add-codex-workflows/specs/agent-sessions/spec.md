# Agent sessions

## Purpose

Let workflows run independent agents and preserve context across selected calls.

## ADDED Requirements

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

### Requirement: Local Codex configuration
The Codex integration SHALL use the local sign-in and project configuration unless explicitly overridden.

#### Scenario: Existing ChatGPT login
- **WHEN** a signed-in user runs a workflow in a trusted project with project instructions
- **THEN** Codex receives those instructions and can complete a turn without a separate API key
