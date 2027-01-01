# Tasks

## 1. Workflow results

- [x] 1.1 Extend the callable types and read-only metadata. Check sync and async returns, type-changing schemas, invalid handler types and unchanged inference without `output` in `tests/workflow.test.ts`.
- [x] 1.2 Parse results inside the workflow scope. Test one parse per nested invocation, invalid results, cancellation and timeout during asynchronous validation.
- [x] 1.3 Document the parsed return type in the README and check the example with the bundled type checker.

## 2. MCP publication

- [x] 2.1 Derive the public schema in discovery. Compare listed schemas with successful object, array, scalar and null responses and verify omission without `output`.
- [x] 2.2 Cover tool errors, unsupported schemas, live schema edits and failed reloads in `tests/mcp.test.ts`. Check that in-flight calls keep their original validator.
- [x] 2.3 Document supported output shapes in the authoring skill and run `npm run check` and `npm run test:plugin`.
