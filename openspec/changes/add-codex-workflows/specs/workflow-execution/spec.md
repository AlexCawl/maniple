# Workflow execution

## Purpose

Let developers use ordinary TypeScript to coordinate local commands, agents, and other workflows.

## ADDED Requirements

### Requirement: Callable workflows
The SDK SHALL return a callable workflow with read-only `meta.name`, `meta.description`, and `meta.input`. Calls SHALL return a promise whose result type is inferred from the handler.

#### Scenario: Nested call
- **WHEN** an asynchronous workflow awaits a workflow with a synchronous handler
- **THEN** it receives the inner handler's result through an ordinary function call
- **AND** the inner handler is not exposed as a public `run` method

### Requirement: Typed workflow inputs
Maniple SHALL infer the caller's input type from the schema and pass only the validated, parsed value to the handler, including on nested calls.

#### Scenario: Input with a default
- **WHEN** a caller omits a boolean field with a default of `false`
- **THEN** the call type-checks and the handler receives `false` as a boolean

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
