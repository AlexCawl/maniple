# Spec Delta

## ADDED Requirements

### Requirement: Workflow selection and authoring instructions
Maniple SHALL publish the following MCP `instructions` as a single line of at most 250 characters in both launch modes.

> Before each task, check for a matching Maniple workflow even if not requested. Run it only if all actions are in scope. To create, edit, or debug workflows, use the workflow-authoring skill. If unavailable, read the MCP resource maniple://docs/sdk

#### Scenario: Server discovery
- **WHEN** a client uses `server/discover` or legacy `initialize`, including with an empty workflow catalog
- **THEN** the response includes the same instructions before any tool call or resource read
- **AND** discovery does not start a workflow or grant permission to run one
