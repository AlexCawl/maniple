# Tasks

## 1. Direct workflow interactions

- [x] 1.1 Export scoped `progress()` and `elicit()`. Document both APIs and test type inference, nested calls, invalid forms, empty confirmation, declined and cancelled answers.
- [x] 1.2 Use `serveStdio()` with the existing direct handlers in both launch modes. Verify JSON results, tool errors, token zero, absent tokens and concurrent progress with the SDK client.
- [x] 1.3 Connect form waits to the SDK's input rounds. Test two questions after one command, identical concurrent calls, changed request tokens, invalid state and replay on modern and legacy connections.
- [x] 1.4 Bind cancellation and cleanup to the live run. Verify form waits preserve the original workflow deadline and accept delayed answers without `timeoutMs`. Test command and turn interruption, disconnects and stale responses.
- [x] 1.5 Forward one-time Codex command approvals. Document the boundary and test exact routing, missing support, refused, stale and unsupported requests with the App Server fixture.

## 2. Live catalog

- [x] 2.1 Load project and user catalogs from `.agents/maniple/`. Move examples and compiler paths. Test name precedence, duplicates, root containment, project trust and bundled SDK resolution.
- [x] 2.2 Watch and atomically replace the catalog. Test missing directories, edits to schemas and helpers, deletion, invalid edits, recovery and pending calls across reloads.
- [x] 2.3 Advertise and send tool list changes through the SDK. Verify subscribed and unsubscribed clients, legacy notifications and fresh `tools/list` responses on the same connection.

## 3. Plugin and verification

- [x] 3.1 Update the README, authoring skill and packaged plugin tests for both locations, migration and reconnect guidance. Check actual Codex refresh behavior separately from protocol delivery.
- [x] 3.2 Run `openspec validate support-mcp-workflow-interactions --strict --no-interactive`, `npm run check`, `npm run build` and `npm run test:plugin`.
