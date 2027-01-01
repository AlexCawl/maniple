# Spec Delta

## ADDED Requirements

### Requirement: URL elicitation
The SDK SHALL accept `elicit({ message, url })` as an alternative to a form. It SHALL return only an `action` of `accept`, `decline` or `cancel`. Acceptance expresses consent to visit the URL. The workflow remains responsible for verifying any external result.

#### Scenario: Consent
- **WHEN** a user accepts a URL request before the external step finishes
- **THEN** the workflow receives `{ action: "accept" }` without credentials, form content or a completion claim

#### Scenario: Refusal or dismissal
- **WHEN** a user declines or dismisses the request
- **THEN** the workflow can continue with the corresponding `decline` or `cancel` action

#### Scenario: Invalid request
- **WHEN** a request combines a URL and a form, includes URL credentials or uses an invalid address
- **THEN** the call rejects before prompting the user

#### Scenario: Mixed questions
- **WHEN** a workflow issues a URL request and a form concurrently
- **THEN** the caller sees one question at a time and each answer retains the result type of its request
