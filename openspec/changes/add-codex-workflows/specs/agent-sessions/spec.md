# Agent sessions

## Purpose

Let workflows run independent agents and preserve context across selected calls.

## ADDED Requirements

### Requirement: Fresh conversations
Each one-shot call and each new session SHALL start without the conversation history of the caller or other agents.

#### Scenario: Independent review
- **WHEN** a developer session is followed by two one-shot reviews
- **THEN** each reviewer starts a separate conversation with no prior turns
- **AND** both can inspect the same project files

### Requirement: Explicit session reuse
A session SHALL retain its own turns until closed and reject further calls after closure.

#### Scenario: Two turns in one session
- **WHEN** a workflow sends a marker and then asks for it in the same session
- **THEN** the agent can return the marker without the workflow resending it

#### Scenario: Closed session
- **WHEN** a workflow calls a closed session
- **THEN** the call fails without starting a new conversation

### Requirement: Local Codex configuration
The Codex integration SHALL use the local sign-in and project configuration unless explicitly overridden.

#### Scenario: Existing ChatGPT login
- **WHEN** a signed-in user runs a workflow in a trusted project with project instructions
- **THEN** Codex receives those instructions and can complete a turn without a separate API key
