# Tasks

## 1. Workflow API

- [x] 1.1 Add the URL overload and shared question queue. Test action-only typing, malformed and mixed requests, all decisions and serialization with forms in `tests/interactions.test.ts`.
- [x] 1.2 Document consent and external verification in the README and authoring skill. Check that the example handles refusal and uses no credentials.

## 2. MCP exchange

- [x] 2.1 Implement URL capability checks and input rounds. Test URL-only, form-only and mixed clients, legacy conversion and retries without repeated side effects.
- [x] 2.2 Verify replay rejection, timeouts, disconnects, cancellation and concurrent calls in `tests/mcp-interactions.test.ts`. Confirm that URL answers cannot grant command approvals.
- [x] 2.3 Run `npm run check` and `npm run test:plugin`. Check a synthetic URL question via Codex App Server without opening a browser or contacting a service.
