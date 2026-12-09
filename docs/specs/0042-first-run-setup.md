# 0042. Bare `pk` is the way in: first run setup on the screen

**Date**: 2026-12-09
**Status**: Accepted
**Amends**: [0005](0005-agent-loop-read-file/index.md) AC-16 (bare `pk` with no model no longer exits 1)

## Summary

Typing `pk` always opens the screen, even on a machine where nothing is configured. With no main model, pk greets you and opens `/setup`: pick a provider, paste its API key (saved in the OS keychain), choose a model. The choice is saved as `model.main` in the user settings file, and the next prompt goes to that model. `pk -p` still needs a configured model and still exits 1 without one; its message now says `Run pk to set one up`.

## Acceptance criteria

- **AC-1**: `prepareSession` takes `allowSetup` (only bare `pk` passes it). With it, no `model.main` and no fake script, the session runs on the stand in model `pk/setup` and its provider, whose every call fails with `provider.no_model`: "No model is set up yet. Run /setup …". `/model` and resume can switch away from it as from any model.
- **AC-2**: The prepared session reports owed setup: `model` (none set) or `key` (the main model's provider has a key source, its env variable is unset or empty, and the keychain has no key). The screen then shows a welcome or missing key notice and runs `/setup` or `/login <provider>` first (`--resume` still runs `/resume` instead).
- **AC-3**: `/setup [provider]` (alias `/onboard`): a pick list of providers, those with catalog models first, each with `key set`, `needs a key` or `no key needed`; the masked key field when pk has no key for it; a pick list of the provider's catalog and settings models plus "Type another model name…", which opens a plain text field (also used when the provider has no listed models). Then it switches the main model and saves it to the user settings file, keeping every other key. Esc at any step changes nothing and says how to come back. An unavailable keychain says to use the environment variable instead.
- **AC-4**: Commands get `ctx.ask(title)`: the secret field, unmasked, showing the text as typed (its tail when long), `enter ok`.
- **AC-5**: `/model`'s list counts an env sourced provider as usable when the keychain holds its key, so models of a provider set up through `/setup` are offered.

## Consequences

A first time user never has to edit JSON or export a variable. A prompt sent before setup gets a clear error in the transcript instead of pk refusing to start. The program test for "bare pk with no model exits 1" is gone; `session-setup.test.ts` and `setup.test.ts` cover the new path.
