## ADDED Requirements

### Requirement: Tool timeout reporting
An unhandled workflow or step timeout SHALL return a tool error naming the operation and timeout duration. Earlier request cancellation SHALL take precedence.

#### Scenario: Operation expires
- **WHEN** a workflow exceeds its deadline
- **THEN** the caller receives the timeout on the original request even if cleanup is pending

#### Scenario: Earlier cancellation
- **WHEN** the client cancels before the deadline and cleanup outlasts it
- **THEN** the request stays cancelled

## REMOVED Requirements

### Requirement: Background timeout reporting
**Reason**: The original request receives the outcome.
**Migration**: Handle the timeout as a tool error on that request.
