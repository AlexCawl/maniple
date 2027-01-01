# Design

## Context

The runtime queues forms per execution. The MCP adapter associates each
answer with a live question across modern retries and legacy requests.

## Goals / Non-Goals

Support a browser step without collecting credentials. Keep service-specific
verification, redirects and token handling in the integrating workflow or
service. Codex approvals remain form-only.

## Decisions

- Overload `elicit` with mutually exclusive `url` and `requestedSchema`.
  Use an absolute HTTPS URL without user information. Allow HTTP only
  for loopback development. Reject mixed modes and malformed URLs before
  queueing. Never fetch the URL or include it in validation errors.
- Use the existing question queue, cancellation and deadline. Check
  `elicitation.url` explicitly. A bare elicitation capability covers forms
  only. A text fallback could expose a sensitive flow outside the client UI.
- Use `inputRequired.elicitUrl` with the existing single-use request state.
  Bind the mode to the waiting question. Return only the action. The SDK
  supplies the legacy elicitation ID where required. Modern retries need
  no separate completion notification.
- Under [MCP URL elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation),
  acceptance permits navigation. Only the external service can confirm
  completion. A workflow needing confirmation must await its own check
  before continuing, within its original deadline.

## Risks / Trade-offs

Authors must avoid personal data, credentials and pre-authenticated links
in messages and URLs. Syntax checks alone cannot identify such data.

## Assumptions to verify

A client advertising URL mode may present it differently. Verify the protocol
exchange on both SDK paths and check Codex separately without using real credentials.
