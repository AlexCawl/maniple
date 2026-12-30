# Implementation tasks

## 1. TypeScript SDK and runtime

- [x] 1.1 Set up the SDK, runtime, MCP, and adapter modules. Document and run the type check and test commands.
- [x] 1.2 Implement `workflow()` and nested calls. Test inferred input types and rejection of invalid input before execution.
- [x] 1.3 Implement `exec()`. Test the working directory, both output streams, and branching on a nonzero exit.
- [x] 1.4 Implement `session()` and `agent()` against a fake adapter. Test reuse, fresh calls, cleanup on error, and Zod validation of replies.

## 2. Codex adapter

- [x] 2.1 Start App Server over stdio with the local profile and project directory. Verify initialization and fresh ephemeral threads using a fake server.
- [x] 2.2 Route interleaved events by thread and turn. Test final replies, structured output, failed turns, and unsupported approval requests.
- [x] 2.3 Implement interruption and cleanup. Test unsubscribe, rejection after close, and pending calls on process exit.
- [x] 2.4 Document and run an opt-in read-only test with local Codex. Verify project instructions, two-turn marker recall, and a separate empty thread.

## 3. MCP integration

- [x] 3.1 Discover trusted workflows and publish their schemas. Verify two distinct tools with an MCP client.
- [x] 3.2 Implement background runs and lookup by ID. Test immediate acknowledgement, reversed completion order, and failure reporting.
- [x] 3.3 Wire cancellation through commands and sessions. Verify that cancelling one run stops its work and leaves another running.
- [x] 3.4 Document local setup, trust boundaries, and result lifetime. Run the example through MCP and retrieve a validated response from Codex.
