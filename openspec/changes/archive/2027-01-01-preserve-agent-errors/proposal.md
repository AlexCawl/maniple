# Proposal

## Why

A failed close can hide the original agent error and mislead a workflow retry.

## What Changes

Preserve the first failure and still report cleanup errors after successful calls.

## Capabilities

### Modified Capabilities

- `agent-sessions` defines error precedence for one-shot calls.

## Impact

The SDK and Codex adapter keep their existing public API.
