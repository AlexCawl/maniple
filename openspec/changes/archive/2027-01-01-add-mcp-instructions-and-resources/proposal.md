# Proposal

## Why

An agent can miss a relevant workflow when the user asks for an outcome
without naming the tool. Clients also lack a way to inspect the workflow
or consult the installed SDK guide through MCP before running anything.

## What Changes

- Publish one line of MCP instructions for finding workflows, respecting
  the requested scope and choosing between the authoring skill and SDK guide.
- Serve the SDK guide with examples at `maniple://docs/sdk`.
- Expose the TypeScript source of each visible workflow and its optional
  Markdown documentation as read-only resources. Follow the same project
  overrides, trust checks and live refresh rules as the tools.

## Capabilities

### New Capabilities

- `workflow-resources` covers discovery and reading of the SDK guide,
  workflow source and companion documentation.

### Modified Capabilities

- `workflow-tools` adds server instructions for workflow selection and authoring.

## Impact

Affects the stdio server, workflow catalog, packaged documentation and
MCP tests. Clients with access to a workflow can now read its entry file.
Existing workflow definitions, tool calls and permissions stay unchanged.
