# Tasks

## 1. Workflow calls

- [x] 1.1 Install `TasksExtension` in the modern stdio factory. Test discovery in both launch modes, unchanged tool and resource lists, and legacy connections without the extension.
- [x] 1.2 Select the mode per fresh `tools/call` after checking direct continuations. Test mixed capabilities on one connection, a retry with changed capabilities, unknown names and creation failure without execution.
- [x] 1.3 Share runtime execution and result conversion. Use `TasksClientExtension` to verify immediate handles, single execution, repeated reads across catalog reloads, parsed outputs and matching tool errors.
- [x] 1.4 Update `VISION.md` and the README to describe one logical invocation with two result paths. Check the examples against both client modes and remove obsolete direct-only guidance.

## 2. Task lifetime and interaction

- [x] 2.1 Connect task cancellation and store shutdown to the runtime. Test cancelled polls, repeated cancellation, concurrent runs, disconnect, late results and timeout precedence during input and cleanup.
- [x] 2.2 Publish progress through task status. Test updates with and without tokens, isolation between tasks and unchanged direct notifications in `tests/mcp-interactions.test.ts`.
- [x] 2.3 Route forms, URL questions and command approvals through task input. Test missing capabilities, dismissal, invalid and stale answers, question expiry within a live parent and one-time approval without replaying commands.
- [x] 2.4 Update the README, authoring skill and bundled SDK guide. Check their descriptions of progress, input, cancellation, connection lifetime and client timeouts against both modes.

## 3. Integration

- [x] 3.1 Run `npm run check` and `npm run test:plugin`. Verify that the installed plugin returns the workflow's final structured result to Codex and that direct clients still work.
