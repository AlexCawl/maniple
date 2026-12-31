# Tasks

## 1. Select the default release

- [x] 1.1 Point the default marketplace at GitHub Latest. Test the default and exact source formats separately, including rejection of mixed versions and registry URLs.
- [x] 1.2 Keep local packaging and release tests usable from `main`. Build an exact package in staging, check its versioned URL and SHA-512 digest, and confirm the checkout stays unchanged.
- [x] 1.3 Document the default commands, explicit release tags and switching registrations in the README. Check that release notes still include the exact tagged command.

## 2. Prepare pinned release tags

- [x] 2.1 Add and document `npm run tag:release -- v<version>`. In a temporary SHA-256 repository, verify the tag's parent and single-file diff, unchanged branch and index, cleanup, and refusal to replace existing tags or accept mismatches.
- [x] 2.2 Enforce the exact marketplace pin before release builds and publication. Test stable and prerelease tags and confirm a tag containing `latest` fails before any GitHub write.

## 3. Verify both installation paths

- [x] 3.1 Extend the HTTPS fixture and tagged Git repository in `tests/release.integration.ts`. Install through Codex with and without `--ref`. Verify exact versions for an older tag, a prerelease and a moving Latest with cold and warm npm caches.
- [x] 3.2 Switch Latest after metadata retrieval and verify the original archive and digest are used. Test missing tags, missing assets and bad integrity without fallback. Run the offline starter checks for both paths.
- [x] 3.3 Run `npm run check`, `npm run test:plugin`, the release build and `npm run test:release` against the proposed manifests. Run `actionlint` and `openspec validate --all --strict`. Keep all test publications local.
