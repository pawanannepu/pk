# 0028. Release and distribution: MIT license, README, a checksum verified install script, and a tag driven release workflow

**Date**: 2026-12-08
**Status**: Proposed

## Summary

pk ships as open source under the MIT license, with a README that takes a new user from install to a first task, and a clean room statement. Users install it with one command: `curl -fsSL https://raw.githubusercontent.com/OWNER/pk/main/install.sh | sh`. The script picks the right binary for the machine, downloads it and `SHA256SUMS` from the GitHub release, checks the hash, and installs `pk` into `~/.local/bin` (or `PK_INSTALL_DIR`). Releases are cut by pushing a tag `vX.Y.Z` that matches the root `package.json` version. The `release` workflow then builds the four binaries on their native runners, runs the end to end test on each, signs and notarizes the macOS binaries when signing secrets are present, writes `SHA256SUMS`, and publishes a GitHub release whose notes come from the matching `CHANGELOG.md` section. The repository slug is the placeholder `OWNER/pk`, kept in one constant (`PK_RELEASE_REPO`) and in `install.sh`, to be set once the public repository exists. Nothing is published until then.

## Requirements

**User stories**:
- As a new user, I want to install pk with one command and reach a first task by following the README.
- As a maintainer, I want a release built and published by CI from a tag, with verifiable checksums.
- As anyone, I want the license and the clean room statement in the repository.

**Acceptance criteria**:
- **AC-1**: `LICENSE` (MIT, "the pk authors") and `CLEAN_ROOM.md` exist at the root. The README links both.
- **AC-2**: `README.md` covers what pk is, the supported platforms (macOS 13 or later on arm64 and x64; Linux x64 and arm64 with glibc 2.35 or later; no Windows, no musl), install, sign in (`pk login`, or a key in the environment), a first task, models and providers, headless mode, permissions, sessions, building from source and contributing.
- **AC-3**: `install.sh` is POSIX `sh`. It maps `uname -s`/`uname -m` to `pk-darwin-arm64`, `pk-darwin-x64`, `pk-linux-x64` or `pk-linux-arm64`, prefers arm64 under Rosetta, and refuses unsupported systems with a clear message (Windows, musl, other CPUs). It downloads from `https://github.com/<repo>/releases/latest/download/` (or `.../download/<tag>/` with `PK_VERSION`) using curl or wget, checks the binary's SHA 256 against `SHA256SUMS` and stops on a mismatch, then installs with mode 0755 into `PK_INSTALL_DIR` (default `~/.local/bin`). If that folder is not on `PATH`, it prints the line to add.
- **AC-4**: `scripts/release.ts` has pure, tested helpers: `checkTag(tag, version)` (the tag must be `v` plus the package version, in semver form), `checksumsFile(entries)` (`<sha256>  <name>` lines, sorted by name) and `releaseNotes(changelog, version)` (the body of the `## [X.Y.Z]` section, or an error when it is missing). Its commands are `verify-tag`, `checksums` and `notes`.
- **AC-5**: `.github/workflows/release.yml` runs on `v*` tags only. It verifies the tag, builds and runs end to end tests on the four native runners, signs and notarizes on macOS only when `APPLE_*` secrets are set (and says so in the log when they are not), then in one job with `contents: write` writes `SHA256SUMS` and creates the release with the notes and the four binaries, `SHA256SUMS` and `install.sh`. Every other job has `contents: read`.
- **AC-6**: `PK_RELEASE_REPO` (`"OWNER/pk"`) and `releaseAssetName(platform, arch)` live in `packages/cli/src/release.ts`, are tested, and are what #40 uses.

## Options considered

- **License**: (1) MIT (chosen: the most common for developer tools, simplest to comply with); (2) Apache 2.0 (adds a patent grant but a longer notice duty).
- **Install channel**: (1) an install script plus GitHub release binaries (chosen: one command, no package manager, works on both systems); (2) Homebrew and npm as well (more channels to maintain; can follow later).
- **macOS signing**: (1) sign and notarize in CI when secrets exist (chosen: the workflow works before an Apple account exists); (2) require signing always (blocks any release until then).

## Decision

**Chosen**: MIT, an install script that verifies checksums, a tag driven release workflow with optional signing, and a placeholder repository constant.

## Feature design

- `LICENSE`, `CLEAN_ROOM.md`, `README.md`, `install.sh` at the root.
- `scripts/release.ts` and `scripts/release.test.ts`.
- `.github/workflows/release.yml`.
- `packages/cli/src/release.ts` and its test.
- `CHANGELOG.md`: an `## [Unreleased]` section stays at the top; a release moves it under `## [X.Y.Z] - date`.

**Critical test scenarios**: tag checks (match, mismatch, missing `v`, not semver); checksum file order and format; notes found, notes missing; asset names for the four targets and an unsupported one; `install.sh` passes `sh -n`.

## Build plan

1. License, clean room statement, README.
2. Install script, release helpers and their tests, the release constant.
3. The release workflow.

## Consequences

**Positive**: the release path is complete and repeatable; users can check what they download.
**Negative**: nothing publishes until `OWNER/pk` is replaced; unsigned macOS binaries need the quarantine flag cleared (the README says how) until signing secrets are set.

## Follow-up

- Set the real repository slug in `PK_RELEASE_REPO`, `install.sh` and the README.
- Homebrew tap and an npm wrapper.
- Signed checksums (minisign or Sigstore).

## Rationale

A checksum verified script and tag driven releases are the smallest complete distribution story for a single binary on two systems.
