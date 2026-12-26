# Workflow tools

## Purpose

Let a coding agent start local workflows through MCP and check their progress independently.

## ADDED Requirements

### Requirement: Workflow discovery
Maniple SHALL expose each discovered workflow as a distinct MCP tool with its declared name, description, and input schema.

#### Scenario: Two workflows in one project
- **WHEN** a client lists tools for a project containing two valid workflows with distinct names
- **THEN** the same MCP server lists both workflows with their respective schemas

### Requirement: Background runs
An accepted invocation SHALL return a run ID before completion and support status and result lookup by that ID.

#### Scenario: Concurrent runs
- **WHEN** two invocations of the same workflow finish in reverse order
- **THEN** each ID returns the status and result of its own run

#### Scenario: Workflow failure
- **WHEN** a workflow raises an unhandled error
- **THEN** the caller can retrieve a failed status and the error for that run

### Requirement: Run cancellation
Callers SHALL be able to cancel a running workflow without affecting other runs.

#### Scenario: Cancellation during an agent turn
- **WHEN** the caller cancels an active run
- **THEN** Maniple interrupts its active turn and reports the run as cancelled
- **AND** no subsequent workflow step starts for that run
