# Workflow execution

## Purpose

Let developers use ordinary TypeScript to coordinate local commands, agents, and other workflows.

## ADDED Requirements

### Requirement: Typed workflow inputs
Maniple SHALL validate inputs against the declared schema before running a workflow, including nested calls.

#### Scenario: Missing required input
- **WHEN** a caller omits a required field
- **THEN** the caller receives a validation error and the workflow body does not run

### Requirement: Command results guide execution
A workflow SHALL receive the exit code, stdout, and stderr of a command run in the project directory.

#### Scenario: Failed tests
- **WHEN** a test command exits with code 1
- **THEN** the workflow can pass its diagnostics to a repair workflow and await its result

### Requirement: Structured agent responses
Maniple SHALL validate the final agent response when a workflow requests structured output.

#### Scenario: Malformed review
- **WHEN** a review omits a required approval decision
- **THEN** the workflow receives a validation error before it can use the response as a decision
