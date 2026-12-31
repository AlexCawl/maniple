## MODIFIED Requirements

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
