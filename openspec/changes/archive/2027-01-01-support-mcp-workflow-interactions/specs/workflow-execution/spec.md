## ADDED Requirements

### Requirement: Workflow progress
The SDK SHALL export `progress(update: { progress: number, total?: number, message?: string }): Promise<void>`. Both numbers MUST be finite when supplied. The workflow author supplies no protocol token.

#### Scenario: Nested progress
- **WHEN** a nested workflow awaits `progress({ progress: 2, total: 5, message: "Testing" })` while another run is active
- **THEN** only the containing run's caller receives the update

#### Scenario: No receiver
- **WHEN** a workflow awaits `progress({ progress: 1 })` without a progress receiver
- **THEN** the promise resolves with no notification and execution continues

#### Scenario: Invalid progress
- **WHEN** a value is non-finite or the progress value fails to increase for the same active request token
- **THEN** the call rejects without sending an invalid update

### Requirement: Workflow elicitation
The SDK SHALL export `elicit({ message, requestedSchema })` for MCP forms. It SHALL return a promise of a result discriminated by `action`. Only `accept` SHALL include `content` with the parsed output type of the supplied Zod object schema.

#### Scenario: Accepted choice
- **WHEN** the caller accepts a form with a field constrained to a set of IDs
- **THEN** the workflow receives `{ action: "accept", content }` with the validated ID and its inferred type

#### Scenario: Confirmation
- **WHEN** the caller accepts a form defined with `z.object({})`
- **THEN** the workflow receives `{ action: "accept", content: {} }` without a separate approval field

#### Scenario: No acceptance
- **WHEN** the caller declines or dismisses the form
- **THEN** the workflow receives `{ action: "decline" }` or `{ action: "cancel" }` respectively and can decide how to continue

#### Scenario: Unavailable or invalid input
- **WHEN** the caller lacks form support, the schema cannot be represented as an MCP form or accepted content fails validation
- **THEN** `elicit()` rejects with the corresponding error and supplies no decision

### Requirement: Interaction lifetime
Progress and elicitation SHALL follow the enclosing workflow's cancellation, deadline and run lifetime, including in nested calls. Maniple SHALL use only the workflow's existing `timeoutMs` deadline for form waits.

#### Scenario: No workflow deadline
- **WHEN** a workflow awaits input without an applicable `timeoutMs` and the connection stays open
- **THEN** elapsed time alone does not end the wait or invalidate the pending answer

#### Scenario: Interrupted question
- **WHEN** a run is cancelled or its workflow deadline expires while awaiting input
- **THEN** the wait rejects with `AbortError` or `TimeoutError` respectively and a late answer cannot restart work

#### Scenario: Answer within the deadline
- **WHEN** the user answers a form before the workflow deadline
- **THEN** execution continues with the remaining time on the original deadline
