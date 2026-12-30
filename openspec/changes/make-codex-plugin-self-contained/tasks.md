# Tasks

## 1. Codex installation and trust

- [x] 1.1 Probe the installed plugin in an isolated Codex profile. Record how to locate the bundled server, active root and authoritative trust state for trusted, untrusted and unknown projects.
- [x] 1.2 Build a versioned marketplace package with the server, runtime, SDK, declarations, dependencies and skill. Document packaging and verify installation without access to the build checkout.
- [x] 1.3 Enable discovery only after confirming trust. Test that an import with a visible side effect never runs for untrusted, unknown or disabled projects. Check manual registration, profile forwarding and read-only thread settings.

## 2. Workflow loading and authoring

- [x] 2.1 Resolve `"maniple"` to the bundled SDK. Test real TypeScript sources and helpers without a package manifest, with a conflicting SDK and with unrelated imports. Verify shared run context and the manual server.
- [x] 2.2 Update the skill and provide isolated type checking. Check a valid starter and a type error without running either workflow or writing project configuration. Verify and document editor completion behavior.
- [x] 2.3 Implement and document the supported catalog refresh path. Test first creation, a schema and handler edit, and the effect on active runs in Codex.

## 3. End-to-end verification

- [x] 3.1 Replace the linked-project assumptions in `tests/plugin.integration.ts`. Install once, run the starter in two clean trusted projects, verify separate catalogs and results, and compare project files before and after.
- [x] 3.2 Update installation and migration instructions. Verify the documented path without a project setup command and run `npm run check`, `npm run build`, `npm run test:plugin` and strict OpenSpec validation.
