# Spec Delta

## ADDED Requirements

### Requirement: Published workflow output schema
For a workflow with `output`, `tools/list` SHALL advertise an `outputSchema` describing the successful `structuredContent` after parsing and JSON conversion. Workflows without `output` SHALL omit `outputSchema`.

#### Scenario: Object result
- **WHEN** a workflow declares an object result with a defaulted field
- **THEN** the published schema describes the parsed object and the successful response includes that field at the top level

#### Scenario: Non-object result
- **WHEN** a workflow declares an array, scalar or null result
- **THEN** the schema describes an object with a required `result` field of that type and both returned representations match it

#### Scenario: Failed validation
- **WHEN** a workflow returns a value that violates its declared schema
- **THEN** the caller receives a tool error without a successful payload

#### Scenario: Unrepresentable schema
- **WHEN** discovery cannot represent the public output shape as JSON Schema
- **THEN** startup identifies the invalid workflow and fails, or a live refresh reports the error and retains the last valid catalog
