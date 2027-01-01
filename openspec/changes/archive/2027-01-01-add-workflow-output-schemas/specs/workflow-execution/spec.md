# Spec Delta

## MODIFIED Requirements

### Requirement: Callable workflows
The SDK SHALL return a callable workflow with read-only `meta.name`, `meta.description`, `meta.input` and the optional `meta.output` schema. Calls SHALL return a promise of the schema's parsed output type when declared. Otherwise the result type SHALL be inferred from the handler.

#### Scenario: Nested call
- **WHEN** an asynchronous workflow awaits a workflow with a synchronous handler
- **THEN** it receives the inner handler's result through an ordinary function call
- **AND** the inner handler is not exposed as a public `run` method

#### Scenario: Declared result type
- **WHEN** an output schema accepts a string and produces a number
- **THEN** the handler can return a string or a promise of a string and the caller receives a promise of a number
- **AND** the type checker rejects a handler returning a boolean

## ADDED Requirements

### Requirement: Workflow output validation
A workflow with `output` SHALL parse its resolved handler result exactly once per invocation before returning it, including on nested calls. Output validation SHALL respect the invocation's existing deadline and cancellation.

#### Scenario: Parsed nested result
- **WHEN** a nested workflow returns a value with a missing defaulted field
- **THEN** the parent receives the parsed value with the default applied

#### Scenario: Invalid output
- **WHEN** the handler result fails output validation
- **THEN** the call rejects with the validation error and the caller receives no unvalidated result

#### Scenario: Interrupted validation
- **WHEN** the workflow times out or is cancelled during asynchronous output validation
- **THEN** the call ends with the corresponding interruption and discards any late result
