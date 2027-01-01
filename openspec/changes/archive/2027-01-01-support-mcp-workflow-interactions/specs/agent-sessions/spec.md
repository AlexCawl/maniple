## MODIFIED Requirements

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
