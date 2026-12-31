# Tasks

## 1. Prepare the versioned plugin

- [x] 1.1 Add the tagged marketplace manifest. Test that the release check rejects invalid tags, version mismatches and registry URLs pointing to another release.
- [x] 1.2 Share the plugin build between local and GitHub packaging. Test both launch paths and the server's reported version. Keep `npm run test:plugin` passing.
- [x] 1.3 Generate the bundled npm archive and static `maniple` metadata. Document the build command and verify the packed manifests, skill, runtime, dependencies, URL and SHA-512 digest against the final bytes.

## 2. Verify installation through Codex

- [x] 2.1 Serve the staged assets over temporary HTTPS. Install through Codex with an isolated profile and empty npm cache. Assert the requested version, download origins and installed files. Test an incorrect digest and verify that no plugin becomes active.
- [x] 2.2 Block network access and npm immediately after installation. Reuse the integration tests to check the starter and obtain `BUG-42` and `API-7` in two clean trusted projects without a model turn.
- [x] 2.3 Document Git, Node.js, npm and Codex prerequisites, tagged installation, migration from `maniple-local`, explicit disablement and rollback. Exercise the instructions against a tagged test repository and the staged assets.

## 3. Automate GitHub Releases

- [x] 3.1 Add a read-only Actions job for version tags. Verify checkout of the tagged SHA-256 commit, locked installation, `npm run check`, local plugin tests and the release installation tests. Pass the tested assets and checksums to the publishing job.
- [x] 3.2 Add a publishing job with per-tag concurrency and release write access. Verify the commit and uploaded draft assets before publication. Test stable and prerelease behavior, changed tags, duplicates and failed uploads with a simulated GitHub API.
- [x] 3.3 Generate release notes with exact install commands. Document tagging, draft recovery and an anonymous smoke test for the first intended release. Verify the rendered commands and run strict OpenSpec validation.
