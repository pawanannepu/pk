# 0017. Login and keychain storage: OS credential stores through their own command line tools, keys never on argv

**Date**: 2026-12-08
**Status**: In Progress

## Summary

`pk login [provider]` and `/login` save a provider's API key in the OS credential store: the macOS Keychain through `/usr/bin/security`, or the Linux Secret Service through `secret-tool` (libsecret). The key travels to the tool over stdin, never as a command argument, and never lands in a file pk writes, a log, a session, an error or headless output. `pk logout [provider]` and `/logout` delete it. Key lookup needs no settings change. A provider whose key source is `{ "env": "VAR" }` uses the variable when it is set, and the saved key otherwise. `{ "keychain": true }` uses only the saved key. Saved keys are read once per process and added to the redaction list. When no credential store works, pk says what to install, or to use an environment variable instead.

## Requirements

**User stories**:
- As a pk user, I want to log in once and have pk keep working across restarts, without keys in plain text.
- As a pk user, I want to log out and have the key gone.
- As a pk user on a machine with no keychain, I want a clear message and a working alternative.

**Acceptance criteria**:
- **AC-1**: The store is `KeyStore { status(), get(id), set(id, key), remove(id) }`. Entries use service `pk` and account `<providerId>`. On macOS the commands are `add-generic-password -U -s pk -a <id> -w <key>`, `find-generic-password -s pk -a <id> -w` and `delete-generic-password -s pk -a <id>`, run through `security -i` with the command line written to stdin. On Linux, `secret-tool store --label="pk <id>" service pk account <id>` takes the key on stdin, `lookup` reads it, and `clear` deletes it. Each run has a 10 second timeout.
- **AC-2**: `status()` is `available`, or `unavailable` with a reason. On Linux the reason is either `secret-tool is not installed (install libsecret-tools)` or `no Secret Service is running (start GNOME Keyring or KWallet)`. On another platform it is `no supported keychain on <platform>`. Every login or logout path prints the reason and the environment variable alternative when the store is unavailable.
- **AC-3**: A key must be 8 to 512 printable ASCII characters with no space, quote or backslash, or `set` refuses it with `That does not look like an API key.`.
- **AC-4**: `pk login [provider]` asks for the provider when none is given (it lists the known providers and the user's settings entries), then reads the key with echo off on a terminal, or from stdin when piped. It saves the key and prints `Saved the <provider> key in the <store name>.` A provider unknown to pk exits 2 with the list. `pk logout [provider]` removes the key and prints `Removed the <provider> key.` (or `No saved key for <provider>.`).
  _Amended in v1.0.3:_ `pk reset [--yes]` (`packages/cli/src/reset.ts`) removes every saved key and subscription sign in at once, along with pk's `paths()` folders (config, state and cache) and the current project's `.pk/settings.local.json`, so a reinstall starts fresh. It prints what it removes and asks for `yes` on a terminal; without a terminal it needs `--yes` and otherwise exits 2. It never removes a folder that is the home folder or holds it (a broad `PK_HOME` or `XDG_*` value), and it names key environment variables that are still set.
  _Amended 2026-12-24:_ `/reset` does the same from the screen. It lists what goes and asks for `yes`, and is refused while a turn runs. The screen then closes, the session's writes finish, the `pk reset` removal runs, and pk replaces itself with a fresh bare `pk` (`packages/cli/src/restart.ts`; none of the run's flags are kept). If something could not be removed, pk exits 1 with the messages instead of restarting.
- **AC-5**: `/login` picks a provider from the same list, then opens a masked secret field (`•` per character, paste works, Enter saves, Esc cancels). The key never enters the input, the transcript or history. `/logout` picks a provider with a saved key. Both report through a notice.
- **AC-6**: `resolveApiKey(source, getEnv, id, keychain)`: `{ env }` uses the variable when it is set, else the saved key, else `provider.missing_key` with `<VAR> is not set. Export it, or run pk login <id>.` `{ keychain: true }` uses the saved key, else `provider.missing_key` with `No saved key for <id>. Run pk login <id>.` If the store is unavailable, it fails with `provider.keychain_unavailable` and the reason.
- **AC-7**: Keys read from the store are cached in memory for the process (a login or logout updates the cache) and added to the secrets that bash output and every outside record are redacted against. A test sends a saved key through a tool result, a log line and an error, and it never appears in any of them.
- **AC-8**: `bun run check` passes. Store tests use a fake runner; no test touches a real keychain.

## Options considered

- **Store access**: (1) the OS tools `security` and `secret-tool` (chosen: present on stock macOS, and in one package on Linux; no native addon inside a single file binary); (2) a native keychain library such as keytar (a native module per platform, which conflicts with `bun build --compile`); (3) an encrypted file (a key on disk still needs a key; the scope rules it out).
- **Secret on argv**: (1) stdin only (chosen: argv is visible to every user through `ps`); `security add-generic-password -w <key>` is safe only inside `security -i`, which reads the line from stdin.
- **Lookup order**: (1) env variable, then saved key (chosen: a CI job or a per shell override still wins, and login needs no settings edit); (2) saved key first (surprising when an exported variable is ignored).
- **Typing the key in the TUI**: (1) a masked field (chosen); (2) send people to a shell (breaks the flow the scope asks for).

## Decision

**Chosen**: a `KeyStore` port with `security` and `secret-tool` implementations in `cli`, an extra `keychain` lookup in `resolveApiKey`, and a masked secret field in the TUI.

## Feature design

- `@pk/provider/src/keys.ts`: `KeyLookup = (id) => { kind: "found"; key } | { kind: "missing" } | { kind: "unavailable"; reason }`. `resolveApiKey` takes it as a fourth argument (optional, default missing).
- `@pk/cli/src/keychain.ts`: `KeyStore`, `createKeyStore({ platform, run })`, `RunTool = (cmd, args, stdin) => { status, stdout, stderr } | undefined`, `isPlausibleKey`, `macCommandLine(...)` (pure quoting), `cachedLookup(store)`.
- `@pk/cli/src/login.ts`: `loginProviders(settings)`, `runLogin`, `runLogout`, `readSecret(io)` (raw mode, no echo), and the `/login`, `/logout` commands.
- `@pk/tui`: `CommandContext.secret(title): Promise<string | undefined>` and a `SecretPanel`.
- `program.ts`: `pk login [provider]` and `pk logout [provider]` subcommands. The registry gets the cached lookup, and `secrets()` includes the cached keys.

**Critical test scenarios**: mac command lines and Linux argv (AC-1); the status reasons (AC-2); key validation (AC-3); resolve order (AC-6); the redaction path (AC-7); `/login` masked entry never in the transcript or history (AC-5).

## Build plan

1. `resolveApiKey` lookup; `KeyStore` with a fake runner; validation; tests.
2. `pk login` and `pk logout`, the TUI secret field, `/login` and `/logout`, wiring the cache and redaction; tests; `bun run check`.

## Consequences

**Positive**: keys live where the OS protects them; nothing to commit by accident.
**Negative**: Linux needs `secret-tool` and a running Secret Service (headless servers often have neither; environment variables remain the way there). macOS may show a keychain access prompt the first time a rebuilt binary reads the key.

## Follow-up

- Windows Credential Manager if Windows support ever arrives.
- `pk login --status` to list which providers have saved keys.

## Rationale

The OS stores are the right home for secrets, and their stock command line tools reach them without a native module, which keeps the single binary simple. Passing the secret only on stdin closes the one leak the tools would otherwise open.
