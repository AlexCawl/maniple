# Release the self-contained Codex plugin

## Context

`make-codex-plugin-self-contained` builds an entire local marketplace.
Its launcher embeds the marketplace name and plugin version in the cache
path. The MCP server also reports a version. All three must agree with the
installed package. This change adds distribution to that baseline and
leaves its activation and trust rules intact.

A public GitHub Release worked with Codex CLI 0.180.0-alpha.5.1, npm 11.21.3
and Node.js 24.12.0 and 26.15.0 on macOS. Codex used `npm pack --ignore-scripts`
during plugin installation. The installed starter ran with outbound network
access blocked and npm disabled.

## Goals / Non-Goals

Keep one build for the local and published plugins. Let a release tag select
both source and installation instructions. Exclude automatic upgrades, a
registry service, npm publication and downloads at server startup.

## Decisions

### Pin the marketplace to the source tag

Track a small release manifest in `.agents/plugins/marketplace.json`.
Keep `plugins/marketplace.json` for the local archive. Include the release
manifest in the same commit as the versioned source so maintainers can
rebuild from the tag without a separate distribution branch. Document
installation with the actual tag in each release.

```sh
codex plugin marketplace add AlexCawl/maniple --ref "v<version>"
codex plugin add maniple@maniple
```

The public marketplace is `maniple`. Its plugin source uses these fields,
with the exact version from `plugins/maniple/.codex-plugin/plugin.json`
substituted before tagging.

```json
{
  "source": "npm",
  "package": "maniple",
  "version": "<version>",
  "registry": "https://github.com/AlexCawl/maniple/releases/download/v<version>/"
}
```

Validate the tag, manifest, registry URL, package and MCP server version
together. A moving `latest` URL could mix metadata and archives from
different versions. Generate the launcher for the selected marketplace
so release installs resolve `plugins/cache/maniple/maniple/<version>`
while local builds keep `maniple-local`.

### Pack the plugin directory

Reuse the compiled plugin, skill, declarations, checker and locked runtime
dependencies from `scripts/package-plugin.ts`. Preserve the existing local
`.tar.gz` for developers. For releases, mark the staged npm package private,
set `bundleDependencies` to `true` and run `npm pack --ignore-scripts` in
the plugin directory. The local archive has an extra marketplace directory
and cannot serve as the npm package.

Generate the extensionless JSON asset `maniple` beside
`maniple-<version>.tgz`. npm requests the unscoped package name at the
registry base URL. Set `name`, `dist-tags.latest` and one `versions[version]`
entry with matching name and version. Set `dist.tarball` to the permanent
GitHub download URL for this tag and `dist.integrity` to `sha512-` plus
the base64 digest of the final archive. Never store a signed redirect URL.

### Publish only verified artifacts

Trigger GitHub Actions on version tag pushes. Validate the tag as
`v<semver>` before using it in paths or commands. In a read-only job,
check out the tagged commit, install locked dependencies, run project
checks, build once and test installation from the staged assets. Use a
temporary HTTPS server for the two files, substituting only the download
origin in test metadata and the marketplace. Verify the production URLs
separately. This keeps test runs out of the public releases list.

Give only the publishing job `contents: write` via `GITHUB_TOKEN`. Pass
the verified files and checksums from the build job. Serialize publication
per tag, verify the tag still points to the built commit and refuse to
overwrite an existing release. Upload both assets to a draft, check names
and digests, then publish. Mark SemVer prereleases accordingly and keep
them out of GitHub's latest stable release selection. A failed upload
leaves a draft for inspection. Remove only that failed draft before retrying.

## Assumptions to Verify

- Verify that the runner can check out this SHA-256 Git repository and
  run a Codex CLI with npm marketplace support in an isolated profile.
- Confirm that the supported npm and Codex versions reject an incorrect
  integrity value. Test both a cold installation and offline first use.
- Verify the real public download URLs and redirects on the first intended
  release. Draft downloads cannot exercise anonymous installation.

## Risks / Trade-offs

- **Client compatibility** → Static metadata serves only the requests used
  for installation. Record tested CLI versions and keep the local installer.
- **Asset replacement** → A digest hosted beside the archive detects
  corruption. Anyone who can replace both can change the plugin. Limit
  write access and issue a new version for corrections.
- **Pinned upgrades** → Users select a new tag explicitly. Include the exact
  commands in release notes so older versions remain installable.

## Migration Plan

After the self-contained plugin change lands, prepare the release manifest
and tag the reviewed source commit. Verify the first public installation in
an empty profile without credentials. For switching versions or moving from
`maniple-local`, finish active runs, remove the old registration, register
the desired tag and carry over explicit disablement under the new plugin ID.
Roll back by selecting the previous tag or using the local archive.
