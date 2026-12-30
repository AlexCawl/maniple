# Codex plugin

## ADDED Requirements

### Requirement: Versioned GitHub releases
GitHub Actions SHALL publish a complete plugin from a matching `v<version>` tag to GitHub Releases without committing build outputs or publishing to an npm registry.

#### Scenario: Publish a verified version
- **WHEN** a maintainer pushes a new version tag that matches the plugin and marketplace and release checks pass
- **THEN** the public release for that tag contains `maniple` and `maniple-<version>.tgz` as assets
- **AND** `maniple` provides npm metadata for that version with the archive's URL on the same release and its SHA-512 integrity value
- **AND** a prerelease version is marked as a prerelease and does not replace the latest stable release

#### Scenario: Reject an invalid or repeated release
- **WHEN** versions disagree, validation or asset upload fails, or the version is already public
- **THEN** no new release becomes public and all previously published assets remain unchanged

### Requirement: Install from a tagged GitHub marketplace
The tagged marketplace SHALL let Codex install the exact plugin version from GitHub Release assets during `codex plugin add` using the npm CLI. No manual download, build, dependency setup or registry account SHALL be required.

#### Scenario: Install once and run offline
- **WHEN** a user registers the release tag in a clean Codex profile and installs Maniple with an empty npm cache
- **THEN** installation retrieves the metadata and the complete plugin archive from that release without fetching packages from npmjs.org
- **AND** the user can check and run the installed starter in a trusted project on first use without network access or npm

#### Scenario: Reject a damaged download
- **WHEN** the archive fails the integrity check in a clean profile
- **THEN** installation fails without activating the plugin or falling back to another source
