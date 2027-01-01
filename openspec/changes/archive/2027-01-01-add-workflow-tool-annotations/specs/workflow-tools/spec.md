# Spec Delta

## ADDED Requirements

### Requirement: Workflow tool annotations
A workflow SHALL accept an optional nonblank `title` and optional `annotations` with boolean `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. Read-only workflow metadata and `tools/list` SHALL preserve the supplied fields, including explicit false values. Maniple SHALL keep tool identity, execution and approvals independent of these hints.

#### Scenario: Partial metadata
- **WHEN** a workflow declares a title and only `openWorldHint` set to false
- **THEN** the tool lists that title and that single hint and remains callable by its original name
- **AND** a workflow without either field lists neither

#### Scenario: Metadata edit
- **WHEN** a visible workflow changes only its title or a hint
- **THEN** a fresh list reflects the change and eligible clients receive a tool list change notification

#### Scenario: Invalid edit
- **WHEN** an edit supplies a blank title, an unknown hint or a non-boolean hint
- **THEN** discovery reports the invalid field and keeps the last valid catalog on refresh

#### Scenario: Command approval
- **WHEN** an agent in a workflow marked read-only requests command approval
- **THEN** the normal one-time confirmation rules still apply
