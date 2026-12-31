## ADDED Requirements

### Requirement: Run lifetime
A run SHALL stop accepting SDK work when its root handler settles. An uncaught failure SHALL interrupt outstanding commands and turns in that run. Subject to existing deadlines, completion SHALL wait for managed work and session cleanup.

#### Scenario: Parallel failure
- **WHEN** a workflow fails while another branch is running an agent or command
- **THEN** the sibling is interrupted and its resources are released before the failure is reported
- **AND** other runs remain active

#### Scenario: Late continuation
- **WHEN** a continuation attempts to start a command, agent, session, turn or nested workflow after its run ends
- **THEN** the operation rejects before starting any work
