# Implementation tasks

## 1. Workflow deadlines

- [x] 1.1 Add and document optional workflow deadlines and TimeoutError. Test validation, stalled promises, nesting and timer cleanup.

## 2. Operation deadlines

- [x] 2.1 Support command timeouts. Document and test interruption, inherited expiry and sibling isolation.
- [x] 2.2 Support agent, session opening and turn timeouts. Document and test late cleanup, interruption and recovery.

## 3. Background runs

- [x] 3.1 Verify MCP reports stable timeout failures, honors earlier cancellation and leaves other runs usable. Run the full checks and build.
