## ADDED Requirements

### Requirement: Agent error reporting
A one-shot call SHALL preserve its original error if cleanup also fails.

#### Scenario: Call and cleanup fail
- **WHEN** session startup or the turn fails and releasing the thread also fails
- **THEN** the caller receives the original failure

#### Scenario: Only cleanup fails
- **WHEN** the turn succeeds but closing its session fails
- **THEN** the caller receives the close failure
