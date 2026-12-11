# Epic: Release

Getting pk into other developers' hands and keeping it current. Part of the [pk scope](index.md).

## Launch

### 29. Release & distribution · in-progress
Package and publish the MVP as open source: license, README with install and provider setup, release builds for macOS and Linux, versioning, and a release pipeline.
**Done when:** a new user installs pk with one command, logs in, and completes a first task by following the README; releases are built and published by CI from a tag; the license and a clean room statement are in the repo.
spec [0028](../specs/0028-release-distribution.md)
- [x] Design it (spec): `/architect release & distribution`
- [x] Build it: `/develop release & distribution`
  - [x] License, clean room statement, README
  - [x] Install script, release helpers and constant
  - [x] Release workflow
  - [x] `pk reset` for a clean uninstall: `brew uninstall` removes only the binary (v1.0.3)
  - [x] Shipped: v1.0.0 (2026-12-09), v1.0.1 (2026-12-10), v1.0.2 and v1.0.3 (2026-12-11), each published by the `release` workflow from its tag
- [ ] Verify it: `/check verify release & distribution`
- [ ] Test it: `/test release & distribution`
- [ ] Review it (fresh model): `/check review release & distribution`
- [ ] Document it: `/document release & distribution`

## Slice 11: Extensibility

### 40. Self update · in-progress
pk checks for new releases and can install them itself.
**Done when:** pk tells the user when a new version exists without slowing startup; updating verifies the download before replacing anything; it can be turned off and never runs during headless mode.
spec [0039](../specs/0039-self-update.md)
- [x] Design it (spec): `/architect self update`
- [x] Build it: `/develop self update`
  - [x] Pure helpers and runUpdate
  - [x] Program wiring and settings
- [ ] Verify it: `/check verify self update`
- [ ] Test it: `/test self update`
- [ ] Review it (fresh model): `/check review self update`
- [ ] Document it: `/document self update`

## Deferred

Out of scope for the current build pass, kept so the plan stays honest.
- **Windows support**: Windows Credential Manager, PowerShell and path handling · needs a decision
- **Screen reader mode**: no spinners or redraws, linear output for screen reader users · needs a decision
- **Linux musl (Alpine) support**: musl builds of the binary and OpenTUI's musl native package; unsupported at launch · needs a decision · from spec 0001
