# Tasks

## 1. Runtime

- [x] 1.1 Centralize run ownership and deadlines. Test sibling interruption, pending cleanup, late calls and timeout isolation. Document run lifetime.
- [x] 1.2 Move session policy into the runtime and pass JSON Schema to harness turns. Verify concurrency, validation, interruption and release with SDK and adapter tests.

## 2. Boundaries

- [x] 2.1 Recover new Codex sessions after disconnect. Test shared reconnection and old session isolation. Document recovery.
- [x] 2.2 Replace the run registry and controls with direct MCP responses. Test listing, JSON values, errors, timeouts, concurrent calls and request cancellation over stdio.
- [x] 2.3 Update the vision, README, authoring skill and integration clients. Verify direct results and catalog isolation in the packaged plugin.

## 3. Integration

- [x] 3.1 Run npm checks, build, packaged plugin and release tests, and strict OpenSpec validation.
- [x] 3.2 Set the plugin tool timeout to one hour, document it and verify the installed setting in both packages.
