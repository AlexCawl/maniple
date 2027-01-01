# Tasks

## 1. Server instructions and SDK guide

- [x] 1.1 Write the bundled SDK guide with inline examples, link it from the authoring skill and check the complete examples with the bundled type checker.
- [x] 1.2 Publish the agreed instructions and SDK resource in the shared server. In `tests/mcp.test.ts`, verify the exact single line, 250-character ceiling, empty catalog, list and read responses on modern and legacy connections.

## 2. Workflow resources

- [x] 2.1 Capture source and optional sibling Markdown for each winning workflow during discovery. Test different filenames and declared names, project overrides, missing docs and symlinks.
- [x] 2.2 Serve concrete URIs from the catalog and update the catalog fixture in `tests/mcp-interactions.test.ts`. Check text, MIME types, empty template results, rejected unknown URIs and reads that never invoke a workflow.
- [x] 2.3 Refresh tools and resources together. In `tests/mcp.test.ts`, verify independent list notifications in both protocol modes, text-only edits, failed reloads, override removal and trust loss.
- [x] 2.4 Document the three URI patterns and source visibility in the README and authoring skill. Check the documented filenames and URIs against a workflow whose declared name differs from its filename.

## 3. Installed plugin

- [x] 3.1 In `tests/plugin.integration.ts`, read the packaged guide offline from an empty project and verify workflow resources appear only for trusted projects. Run `npm run check` and `npm run test:plugin`.
