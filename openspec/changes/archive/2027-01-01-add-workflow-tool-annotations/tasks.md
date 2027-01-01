# Tasks

## 1. Author metadata

- [x] 1.1 Add title and typed hints to workflow definitions and frozen metadata. Test omission, explicit false values, invalid fields and mutation of the original options.
- [x] 1.2 Explain all four hints in the README and authoring skill. Check the example with the bundled type checker.

## 2. MCP discovery

- [x] 2.1 Publish and validate the metadata in discovery. Test listed fields, invalid reloads, project overrides and metadata-only notifications in `tests/mcp.test.ts`.
- [x] 2.2 Verify a hinted tool still uses its declared name and the existing approval path with the Codex fixture. Run `npm run check` and `npm run test:plugin`.
