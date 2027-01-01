# Spec Delta

## ADDED Requirements

### Requirement: URL questions across requests
Maniple SHALL send URL questions only to clients declaring URL elicitation support. Each answer SHALL resume only its originating execution, under the original workflow deadline. Maniple SHALL leave opening the URL to the client.

#### Scenario: Unsupported mode
- **WHEN** a client with only form support receives a call that needs URL elicitation
- **THEN** the URL request rejects without presenting a fallback form or opening the URL

#### Scenario: Mixed rounds
- **WHEN** a workflow runs a command, asks a URL question and then requests a form
- **THEN** the client receives the URL and message followed by the form on the same logical call
- **AND** the command runs once and neither answer can satisfy the other question

#### Scenario: Interrupted or stale request
- **WHEN** the run times out, is cancelled or disconnects while awaiting a URL decision
- **THEN** the pending question closes and a later reply cannot resume the workflow
