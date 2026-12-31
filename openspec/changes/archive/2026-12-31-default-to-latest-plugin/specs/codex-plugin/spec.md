# Codex plugin

## ADDED Requirements

### Requirement: Select the plugin release at installation
Registering `AlexCawl/maniple` without `--ref` SHALL select the public release marked Latest on GitHub when the user runs `codex plugin add maniple@maniple`. Registering with `--ref v<version>` SHALL select only the named release, including a published prerelease.

#### Scenario: Install the latest stable release
- **GIVEN** a user registered the marketplace without a ref while `v0.2.0` was Latest
- **WHEN** the user installs after `v0.3.0` becomes Latest and a newer `v0.4.0-rc.1` prerelease or draft exists
- **THEN** Codex installs `0.3.0` without requiring another marketplace registration

#### Scenario: Request a specific release
- **GIVEN** `v0.3.0` is Latest
- **WHEN** a user registers with `--ref v0.2.0` or `--ref v0.4.0-rc.1` and installs the plugin
- **THEN** Codex installs the exact requested version even if Latest changes

#### Scenario: Selected release is unavailable
- **WHEN** the requested tag, release metadata or archive is unavailable
- **THEN** registration or installation fails without substituting a different version
