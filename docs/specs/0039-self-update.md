# 0039. Self update: a cached start check and `pk update` with checksum verification

**Date**: 2026-12-08
**Status**: Proposed

## Summary

**The start check.** When the full screen opens, pk reads `<state>/update-check.json`. If the cached latest release is newer than the running version, an info notice says so and points to `pk update`. When the cache is missing or a day old, pk asks the GitHub releases API for the latest release in the background, with a 5 second limit, and writes the answer for next time.

Start-up never waits on the network.

The check never runs:

- in `pk -p` (headless);
- when `update.check` is `false` in user settings;
- when `PK_NO_UPDATE_CHECK` is set;
- while the release repository is still the `OWNER/pk` placeholder (spec 0028).

**`pk update`** installs the latest release, in this order:

1. It finds this platform's asset (`releaseAssetName`) and the release's `SHA256SUMS`.
2. It downloads both and checks the binary's SHA 256 against its line.
3. It writes the binary beside the running one, mode `0755`, and runs it with `--version`, checking that it reports the new version.
4. It replaces the running binary with one rename.

If any step fails, nothing is replaced and the temporary file is removed.

`pk update --check` only reports. Running from source (`bun`) is refused. A binary in a folder you cannot write to gives a clear message.

## Requirements

**User stories**:
- As a user, I want to hear about new versions without pk slowing down or calling home in scripts.
- As a user, I want an update to be verified before it replaces my working binary.

**Acceptance criteria**:
- **AC-1**: `updateCheckEnabled` is false for `update.check: false`, for a set `PK_NO_UPDATE_CHECK` (other than `0`), and for the `OWNER/` placeholder. The check runs only in the interactive path. `startupUpdateNotice` answers from the cache. When the cache is a day old or more, it starts a refresh it does not wait for. It never throws.
- **AC-2**: `isNewer` compares `major.minor.patch`, ignoring a leading `v` and any `-suffix`. `parseRelease` keeps only `https` asset URLs. `parseChecksums` reads `SHA256SUMS` lines.
- **AC-3**: `runUpdate(deps, check)` reports when pk is up to date. With `check`, it only reports a newer release. It refuses without a platform asset or without `SHA256SUMS`.
- **AC-4**: Nothing is replaced unless the SHA 256 matches and the new binary prints the new version. The swap is one `rename`, and a failed attempt removes its temporary file. `EACCES` or `EPERM` gives a message about write rights.
- **AC-5**: `Settings.update.check` is user only.

## Options considered

- **Check timing**:
  1. Read the cache at start and refresh behind (chosen). It never slows start-up, and the notice is at most a day late.
  2. Check on every start and wait (slow, and noisy offline).
- **Verification**:
  1. `SHA256SUMS` from the same release, plus a run of `--version` (chosen). It catches corrupt or truncated downloads and broken builds.
  2. Signature verification with a pinned key. That is stronger, but needs key management first; it is listed as a follow-up. On macOS the binary is also signed and notarized when the release secrets exist (spec 0028).
- **Replace method**:
  1. Write beside the binary, then rename (chosen). Atomic on one file system, and a running process keeps its old inode.
  2. Overwrite in place (a crash halfway breaks pk).

## Decision

**Chosen**: a cached, non-blocking start check that is off in headless mode and can be turned off, and `pk update` with checksum and run checks before one atomic rename.

## Feature design

- `packages/cli/src/update.ts`:
  - Pure parts: `parseVersion`, `isNewer`, `updateCheckEnabled`, `parseRelease`, `parseChecksums`, `parseUpdateCache`, `updateNoticeText`.
  - Effectful parts: `latestRelease`, `startupUpdateNotice`, `runUpdate`, `UpdateError` (`cli.update`).
- `packages/cli/src/program.ts`: the `update [--check]` command, and the notice after the session starts.
- `schema`: `Settings.update`, added to `USER_ONLY_SETTINGS`.

**Critical test scenarios**:
- Version order.
- Parsing.
- The enable rules.
- A cache hit versus a stale cache with a background write.
- A full update against a temporary binary.
- A checksum mismatch.
- A broken new binary.
- `--check`.
- Up to date.
- A missing `SHA256SUMS`.
- Running from source.
- The placeholder repository.

## Build plan

1. Pure helpers and `runUpdate`; tests.
2. Program wiring and settings; `bun run check`.

## Consequences

**Positive**:
- Users learn about releases, and updating is one safe command.

**Negative**:
- The check calls GitHub once a day from interactive sessions, unless it is turned off.
- An install that needs root needs `pk update` run with the same rights.

## Follow-up

- Signed release manifests.
- Release notes in the notice.
- Update channels.

## Rationale

A day-old cache is good enough for a release notice and costs start-up nothing. Verifying both the checksum and that the binary runs, before an atomic swap, means a bad download can never leave you without a working pk.
