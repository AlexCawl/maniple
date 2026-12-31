# Select a Codex plugin release

## Context

The public marketplace on `main` and at `v0.2.0` currently pins the same
version and registry. Codex reads the selected Git snapshot when registering
the marketplace. npm resolves the package when installing the plugin.
A temporary marketplace using `maniple@latest` fetched the real `0.2.0`
archive and passed the offline plugin suite.

## Goals / Non-Goals

Keep the existing two Codex commands and the GitHub Releases distribution
from `publish-codex-plugin-releases`. Selection applies to installations.
Leave automatic updates, runtime downloads and the local marketplace out
of scope.

## Decisions

### Resolve the default through GitHub

Use this source in `.agents/plugins/marketplace.json` on `main`.

```json
{
  "source": "npm",
  "package": "maniple",
  "version": "latest",
  "registry": "https://github.com/AlexCawl/maniple/releases/latest/download/"
}
```

[GitHub Latest](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)
excludes drafts and prereleases. The existing publisher sets the Latest
flag on stable releases. Using the [latest asset URL](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)
avoids maintaining an index or committing a version bump to the default
marketplace after every release.

Only the metadata lookup follows Latest. Each release's `maniple` asset
already maps `dist-tags.latest` to its own version and names an exact tarball
URL with SHA-512 integrity. If Latest changes after metadata resolution,
the selected archive and digest still match.

### Pin the manifest before pushing a tag

A Git ref selects a marketplace file. Tagging a commit that still contains
`latest` would let an old tag install a newer package. Provide a local
`npm run tag:release -- v<version>` helper to replace the bare `git tag`
step. In a temporary detached worktree at the reviewed commit, generate
the exact version and registry from `releaseFor(tag)`. Commit only the
marketplace change and create the local tag on that child commit. Leave
the original branch, index and working files untouched. Refuse existing
tags and mismatched versions. Clean up the worktree on failure or success.

The maintainer pushes the tag as today. The existing workflow builds the
tagged source. Require an exact manifest in the tag checks and publisher.
Keep local builds usable on `main` by deriving the pinned source for staging
without editing the checkout. Never relax publication checks to accept
`latest`. Preserve the existing `v0.2.0` tag and release assets.

## Assumptions to Verify

Exercise both paths with a temporary SHA-256 repository and HTTPS server.
Serve distinct versions, move Latest between registration and installation,
then change it again after serving metadata. Verify the installed version,
request paths and offline startup. Cover both empty and previously used
npm caches.

## Risks / Trade-offs

- A release tag points one commit beyond the reviewed source. Check the
  parent and the single-file diff in the tag helper tests.
- A missing release or failed integrity check must surface an error.
  Falling back to Latest would make a version pin unreliable.

## Migration Plan

Publish the updated default manifest on `main`. Existing tagged installs
stay pinned. Users with an older marketplace snapshot can remove the old
registration and repeat setup with or without a tag. Show both forms in
the README and retain exact install commands in release notes. To roll
back the default, restore the last known working pin on `main`.
