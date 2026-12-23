# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.4] - 2026-12-24

### Added

- `/reset` does what `pk reset` does without leaving pk. It lists what it removes (saved keys, settings, chats, history, costs, memory notes, your own commands, logs and caches) and asks you to type `yes`. pk then restarts on first run setup, like a new install.

### Fixed

- OpenRouter no longer refuses a short message with "requires more credits, or fewer max_tokens" when the account still has credit. Some models list almost their whole context window as the output limit (over 900,000 tokens), and pk asked for all of it on every request. pk now asks for at most 64,000 output tokens when the limit comes from a provider's model list; set `maxOutput` under `models` in your settings to change it for a model.
- When the sandbox blocks a command's network access, pk again tells the model so on Macs with a newer `curl`, whose error message changed wording.

## [1.0.3] - 2026-12-11

### Added

- `pk reset` removes everything pk saved, so the next `pk` starts like a fresh install: every API key and sign in in your keychain, your settings (including the model you picked), chats, history, costs, logs and caches, and the current project's `.pk/settings.local.json`. It lists what it removes and asks you to type `yes`; `--yes` skips the question. `brew uninstall pk` removes only the binary, so run `pk reset` first when you want a clean slate. Homebrew now says so after installing.

## [1.0.2] - 2026-12-11

### Fixed

- The context window pk shows is now the model's real one. For OpenAI and xAI models, whose own model lists leave it out, pk reads it from OpenRouter's public model list. When pk cannot learn a model's window (for example a local Ollama or LM Studio model), the screen shows it as unknown instead of a made-up 128k; set `contextWindow` under `models` in your settings to give it.
- The start notice now names a model whose context window pk does not know, even when its price is known.
- When a provider's model list arrives after pk starts, the main model's context window updates before the next request instead of keeping the default for the whole session.
- The logo on the start screen no longer shows broken lines and gaps in macOS Terminal: there pk draws it with whole cells at twice the size.
- The logo's tip is amber (`#F8B020`), matching the design.
- The TOKENS panel says `1 call` instead of `1 calls`.

## [1.0.1] - 2026-12-10

### Changed

- Faster installs: each release now also ships `.tar.xz` and `.tar.gz` archives. The install script and Homebrew download the `.tar.xz` (about 40 MB on Linux and 28 MB on macOS, instead of 100–120 MB). If `xz` is not installed, the script uses the `.tar.gz`, and if neither archive is there it downloads the plain binary.
- The install script shows a progress bar with percentage, speed and time left, plus a status line for each step. A connect timeout stops downloads from hanging on an unreachable server.
- Homebrew installs use the same connect timeout and print next steps after installing.
- On Windows (WSL), the install script says it is running under WSL 2 and stops early with a fix on WSL 1 or on Ubuntu older than 22.04. When your shell already adds `~/.local/bin` to PATH, it tells you to open a new terminal instead of asking you to edit your profile.

## [1.0.0] - 2026-12-09

### Added

- The first `pk` project: a TypeScript workspace on Bun 1.4.4, split into one package per module (`schema`, `env`, `provider`, `provider-openai`, `permissions`, `tools`, `agent`, `tui`, `headless`, `cli`). Most of them are stubs for now (see spec 0001).
- `pk --version` and `pk --help`. Bare `pk` says interactive mode is not built yet and prints the help.
- One standalone `pk` binary per target, built with `bun run build`: macOS arm64, macOS x64, Linux x64 and Linux arm64 (glibc). The binary does not load a project's `.env` or `bunfig.toml`.
- A clear exit message when pk runs on Windows or on musl Linux (such as Alpine), instead of a native library crash.
- A fixed table of exit codes: 0 for success, 1 for failure, 2 for a usage error, and 128 plus the signal number when pk stops on a signal.
- A hidden `pk __tui-smoke` command that shows an OpenTUI and Solid hello screen, handles a resize and then exits, restoring the terminal. It proves the UI stack works inside the compiled binary.
- In the compiled binary, OpenTUI's native library is loaded from a private pk cache folder (`<cache>/native/<id>/`, mode 0700) instead of the shared temp folder. pk refuses to start, with one message for each cause, if that folder or any folder above it could be changed by another user. Copies left unused for more than 7 days are removed.
- Data folders from `paths()`: `~/.pk` on macOS, the XDG folders on Linux, or `PK_HOME` for everything when it is set.
- Shared building blocks in `@pk/env`: crash safe `atomicWriteFile` and `appendJsonl`, a JSONL logger under `<state>/logs/` (rotates at 5 MB, never writes to stdout, `--debug` mirrors it to stderr), a `redact()` helper that the logger and the error output pass everything through, and the `PkError` base class.
- `bun run check`, which runs Biome lint, a type check of every package, a module boundary check (`scripts/check-boundaries.ts`) and `bun test`. Tests never touch your real home folder. `bun run test:e2e` drives the compiled binary through a pseudo terminal.
- GitHub Actions: `ci.yml` runs `check` on Ubuntu 22.04 and macOS 15, and `build.yml` builds and smoke tests every target on that target's own runner.
- pk's own data shapes in `@pk/schema`, each written once as a Zod 4 schema that gives both the TypeScript type and the runtime check: messages and content blocks (text, image, reasoning, tool calls and results), tool definitions, token usage and cost, provider stream events, the `AgentEvent` stream the UI reads, saved file records and settings. No vendor field appears in them, and a test fails if one ever does, so adapters translate at their edge (see spec 0002).
- `checkConversation` reports a tool call with no result, an orphan or duplicate result, and a reused call ID. `repairConversation` always returns a conversation that passes the check, adding the error result "No result was recorded for this call." where one is missing.
- Model references written as `provider/model` (for example `openrouter/anthropic/claude-x`), split at the first `/`, with a clear message when the provider part is not valid.
- Cost tracking that never counts an unknown price as zero: `sumCosts` returns the known total in micro dollars plus how many calls had no known cost.
- `checkStreamOrder`, which reports every ordering problem in a provider stream (a missing or repeated `stop`, a tool call delta with no start, a call left open), so adapters and the fake provider can be tested against one set of rules.
- Session files that survive damage and upgrades. Each file starts with a versioned header. An older file is upgraded in memory as it is read, a newer one stops with `session.too_new`, and broken or unknown lines are skipped and counted instead of failing the whole file. Reading a session back repairs the conversation so it can always resume.
- Images in saved sessions are stored as separate blob files named by the SHA 256 of their bytes. An image whose blob is gone reads back as `[image unavailable]`.
- Record shapes for the cost log (`<state>/costs/<YYYY-MM>.jsonl`) and the prompt history (`<state>/history.jsonl`). The writers for both come in later features.
- Settings from up to three files plus command flags, applied in this order: your user file, `.pk/settings.json`, `.pk/settings.local.json`, then flags. An unknown key is a warning, a wrong type is an error that lists every problem, and an API key written as plain text is rejected without echoing the value. A published JSON Schema at `schemas/settings.schema.json` gives editors completion, and `bun run schemas` regenerates it.
- A project's own settings files can never send your API key to another server or loosen your permission checks: `providers`, `permissions.mode` and `permissions.allow` are dropped from them with a warning, while their `deny` and `ask` rules still apply. A broken project file stops pk and suggests `--no-project-settings`.
- The `pk --no-project-settings` flag, listed in `pk --help`. Settings loading is built and tested, but pk does not load settings at startup yet, so the flag has no effect today.
- Project detection: pk finds your project root as the nearest folder with `.pk` or `.git` (your home folder never counts) and gives each project a stable key, so two folders with the same name never share data.
- Sortable IDs with a type prefix (`ses_`, `msg_`, `call_` and so on). IDs made later always sort after earlier ones, even when the clock moves backward.
- Private files: sessions, blobs, costs and history are written as `0600` files inside `0700` folders, readable only by you. `ensurePrivateDir` also tightens an existing folder you own.
- pk's visual language for the full screen UI, written down in `docs/design.md`: a near black canvas with white and grey linework, panels framed only at their corners, and three signal colors with one meaning each (amber for running or waiting on you, green for done or added, red for failed or removed). A test fails if the doc and the code's color tokens or glyph names drift apart (see spec 0003).
- The building blocks of the full screen UI in `@pk/tui`: a header with status lamps, a footer legend for mode, model, tokens and cost, a left rail (session, context, plan, files) and a right rail (activity, tokens, cost), a transcript for your messages, replies, reasoning, tool calls with diffs, notices and error blocks, a permission panel, and an input that grows from 1 to 8 rows. While the transcript is empty, a slowly turning Braille globe and three tips fill the center, and the globe stops after 60 seconds.
- The screen adapts to your terminal. Both rails show at 140 columns or more, only the right rail from 100 to 139, and no rails below 100. Ctrl+B or F2 hides them at any width. Below 60 columns or 16 rows a notice gives the current and minimum sizes, and your draft, scroll position and any open permission request are kept until the window grows again.
- Correct output without color or Unicode. With `NO_COLOR` set, no color is written, and every state still has a glyph or word (diff rows keep their `+` and `-` signs). A 16 color terminal gets its own palette slots. A locale that is not UTF-8, or `ui.ascii: true`, switches every glyph to plain ASCII.
- A permission panel that is hard to approve by accident. It ignores every key for the first 300 ms after it opens, so a keystroke meant for the input never approves anything. Then `y`, `a` and `n` allow once, allow for the session, or deny. A second request waits in line behind the first, and the tool input it shows passes through `redact()`.
- Scrolling with the mouse wheel and PgUp/PgDn. The view follows new content while you are at the bottom, and shows a `↓ new` marker when you have scrolled up. Dragging selects transcript text only and sends it to your clipboard with OSC 52. The footer says `copy sent`, never `copied`, because the terminal cannot confirm it. When the terminal or tmux would drop the copy, a notice tells you how to select natively or turn on tmux's `allow-passthrough`.
- Text from outside the UI (model output, tool output, file paths, errors) is cleaned before it is drawn, so control characters and escape sequences can never repaint or take over your terminal.
- Two new user settings under `ui`: `background` (`"pk"` paints pk's canvas, the default; `"terminal"` keeps your terminal's own background) and `ascii` (forces ASCII glyphs). Both are user only, so a project's settings file setting them is dropped with a warning. `schemas/settings.schema.json` includes them.
- `ToolDisplayDetails` and `FileTouch` in `@pk/schema`, the shapes a tool result uses to hand the UI a diff and the files it touched.
- A hidden `pk __tui-demo [--speed <n>] [--exit-after <ms>]` command that plays a scripted session (replies, tool calls, a diff, two permission prompts and an error) through the real full screen UI, so you can see and test the whole screen before the agent loop exists.
- One provider interface in `@pk/provider` that every model adapter implements: a call takes a `ModelRequest` and one `AbortSignal`, and streams pk's own events (text, reasoning, tool calls, usage, stop). No vendor type crosses it (see spec 0004).
- An OpenAI compatible adapter in `@pk/provider-openai`, built on the official `openai` SDK (pinned at 7.56.0). The same code talks to OpenAI, OpenRouter, Groq and a local Ollama: you change only the `baseURL`, the API key and the model name in your user settings. OpenRouter's reported cost is kept as `providerCostMicroUsd`, and cached tokens are counted apart from new input.
- The adapter ignores `OPENAI_ORG_ID`, `OPENAI_PROJECT_ID`, `OPENAI_BASE_URL` and the SDK's own logging, so your environment can never redirect requests or add headers. It sends only the request body fields the spec lists, and never a temperature or an organization header.
- Tool calls arrive whole and safe to run. Pieces of a call are grouped even when a server leaves out the index or the id. A name with characters a tool name can't have is repaired. Arguments that are not a JSON object, or a reply cut off at the output limit, give the call an `inputError` instead of running it with broken input.
- Clear provider errors instead of crashes. Every failure is a `ProviderError` with a stable code (such as `provider.auth`, `provider.rate_limited` or `provider.network`) and a message that names the provider and says what to do, for example `Is the local server running?` for a local URL. Text the server sent is added as `Server said: …`, with your key scrubbed out and HTML pages never echoed.
- One retry policy, `withRetry`: up to 4 retries for errors that can be retried, but only while nothing has been shown yet, so a reply is never repeated. It honors the server's `retry-after` wait, stops at once when that wait is over 60 seconds, and otherwise backs off with jitter up to 30 seconds. Each retry calls `onRetry`, and `retryNoticeText` gives the text for the notice.
- A timeout wrapper, `withTimeouts`: a call fails with `provider.timeout` after 5 minutes with no event, either before the first one or between two. Time you spend reading an event never counts.
- Stopping a call at any point (an abort) ends the stream with `stop` reason `aborted`, cancels the HTTP request, and never throws.
- API keys are read from an environment variable at the start of every call, so a key you export later takes effect on the next call. A provider with no key source (like a local Ollama) sends `Bearer pk-no-key`. Setup problems have their own messages: a missing key names its variable, and no model set names your user settings file.
- A built in `openai` provider entry (key from `OPENAI_API_KEY`, base URL `https://api.openai.com/v1`) that a `providers.openai` entry in your user settings replaces whole.
- A scripted fake provider, `createFakeProvider`, for offline tests. It plays a `FakeScript` one step per call, including scripted errors and slow streams, and checks every script against the stream rules. A script file named by `PK_FAKE_SCRIPT` serves every model ref.
- Logs for each provider call through the pk logger (attempt, timings, retries, final failure), with metadata only: prompts, model output and keys never appear in them.
- Recorded replies (`src/fixtures/*.sse`) from all four servers, so the adapter is tested fully offline. An opt in live test runs against a real endpoint only when `PK_LIVE_TEST=1` is set, and is never part of `bun run check`.
- The provider setup in `cli` is built and tested, but `pk` does not call it yet. The agent loop (feature #6) connects it, so you can't chat with a model from the binary today.
- You can chat with a model from `pk` now. Bare `pk` opens the full screen UI on a real agent session: ask about a file, the model reads it with the `read_file` tool, and its answer streams onto the screen. Ctrl+C closes the session (waiting at most 1 second for it) and exits with code 130 (see spec 0005).
- `pk` checks its setup before the screen opens. No model set, an unknown provider, or a `PK_FAKE_SCRIPT` file that can't be read or parsed prints `pk: <message>` and exits 1. A missing API key is not checked at startup: your first prompt ends with the `provider.missing_key` error and the hint `set the env var named above, then restart pk`.
- The agent loop in `@pk/agent` (`createAgentSession`). It streams a reply, runs the tool calls in order, sends the results back, and repeats until the model is done. Every event carries a `seq` that starts at 0 and rises by one across the whole session, and every turn ends with exactly one `turn_end`.
- Prompts you send while a turn runs wait in line and run in order, each as its own turn. An empty or blank prompt is ignored.
- Interrupting a turn stops it wherever it is: in the model's stream, while waiting on your permission answer, or in a running tool. The turn ends `interrupted`, calls that never ran get a result saying so, and waiting prompts are dropped with the notice `Dropped N queued message(s).` A tool that finishes after the interrupt has its result thrown away.
- A turn limit: one prompt may make at most `limits.maxTurns` model calls (50 when unset), then the turn ends `turn_limit`. Retries of the same call don't count. Your next prompt continues with the full history.
- Tool failures go back to the model as error results, and the turn goes on. An unknown tool, broken arguments and input that fails the tool's schema each have their own fixed text and are caught before any permission question, so bad input never prompts you. Error texts pass `redact()` and are cut to 2,000 characters.
- Provider trouble never ends your session. Each retry shows a `provider.retrying` notice, and a final failure ends the turn with its error code. The half finished reply is dropped, earlier steps of the turn are kept, and the conversation is repaired so your next prompt works. Any other failure shows `pk hit an internal error. See the log for details.` and the raw error goes only to the log.
- Notices for odd replies: `agent.empty_reply` when the model sends nothing, and `agent.output_cut` when a text reply hits the output limit. Each model call reports its token usage with the model and the provider's cost when the provider sends one, otherwise the cost is marked unknown.
- The `read_file` tool. It returns lines `cat -n` style (the line number, a tab, then the line), 2,000 lines at a time by default, with `offset` and `limit` to pick a window and a footer saying which `offset` reads more. A line over 2,000 characters is cut with a marker, never in the middle of a character, and the output stops before 100 KB on a whole line. A BOM and CRLF line endings are removed, and an empty file says `(the file is empty)`.
- `read_file` refuses, with a clear message the model can act on, a file that doesn't exist, a directory, something that isn't a regular file, a file pk may not read, a file over 10 MB (checked before reading), a binary file, and an `offset` past the end.
- `read_file` only reads inside your project for now. A path that leaves through `..`, an absolute path outside, and a symlink pointing out of the project are all refused, checked on real paths so a symlinked root such as `/tmp` on macOS still works. `~` is not expanded.
- The permission check before every tool run, `decide` in `@pk/permissions`. Read tools run without asking; any other kind asks you first. `allow_session` lets that tool run for the rest of the session without asking, and a deny with a note sends the model `denied by user (note: …)`. Modes and rules come with #7 and #10.
- The tool interface in `@pk/tools`: `defineTool` turns a Zod input schema into the JSON Schema the model sees and checks the model's input against it. Tools read the disk only through a `FileSystem` port that `cli` builds, and report what they read so the session keeps a read ledger (the latest stamp per file) for the edit tools to come.
- A placeholder system prompt (version 1) naming the project root, today's local date and the tools. The real prompt comes with #17.
- Four permission modes (see spec 0006). `normal` asks before every write, command and network call. `accept_edits` runs writes without asking but still asks for commands. `plan` is read only: writes and commands are blocked without a prompt. `skip_all` runs everything without asking. Read tools never ask in any mode. One pure table in `decide` (`@pk/permissions`) holds every rule, and a plan mode block wins over anything you allowed for the session.
- A call blocked by plan mode never runs. The model gets the result `blocked by plan mode: pk is read only right now, …`, which tells it to keep exploring and describe its plan, and the turn goes on. The screen shows the call dim as `blocked`.
- `pk --mode <normal|accept_edits|plan>` picks the starting mode. Without it, pk uses `permissions.mode` from your user settings, and otherwise starts in `normal`. Any other value for `--mode` is a usage error (exit 2).
- `pk --dangerously-skip-permissions`, the only way to turn on `skip_all`. It prints a red line `skip all: every tool runs without asking` in the transcript each time the mode enters `skip_all`, and the footer's mode marker stays red. Using it together with `--mode` exits 2 with `pk: --mode and --dangerously-skip-permissions cannot be used together.`
- Shift+Tab switches modes while you work, even mid turn: `normal`, `accept_edits`, `plan`, then back to `normal` (with `skip_all` added to the cycle only when pk started with the skip flag). The footer and the SESSION rail follow the change, and the footer hints now include `shift+tab mode`. Shift+Tab is ignored for the first 300 ms after a permission prompt opens and while the note field is open. A prompt that is waiting is decided again under the new mode: if the new mode allows the call, it runs with the notice `allowed by accept edits mode` (or `skip all`), and if it blocks the call, the call gets the plan mode result.
- A fourth answer on the permission panel: `[e] deny and explain` opens a one line note field. Enter sends the note, Esc goes back to the keys, and a note with something in it sends `denied by user (note: …)` to the model so the turn continues. Notes are capped at 500 characters, pasted newlines become spaces, and control characters are removed.
- A plain deny now stops the turn. The denied call gets `denied by user`, every later call in the same reply gets `not run: the user denied an earlier call in this reply` without being checked or run, and the turn ends with reason `denied` and the line `stopped: you denied a tool call`. Your next prompt continues with the full history, so the model sees what you said no to.
- For a command tool, `[a]` now reads `[a] this command` and allows only that exact command string for the session. A write or network tool's `[a]` still allows the whole tool. Session allows last until the session closes, across mode changes.
- `session.setMode(mode)` and a `mode` getter on the agent session, plus a `mode_change` event in the `AgentEvent` stream. `TurnEndReason` gains `denied`. `@pk/schema` exports `PLAN_BLOCKED_TEXT`, `NOT_RUN_TEXT` and `classifyResultText`, so the screen and later readers match these results the same way. `mode_change` is not saved to session files yet (#24 decides that).
- Tools gain `permissionKey(input)`, the key a session allow is stored under. A command (`execute`) tool must declare `sessionKey`, and the type check refuses one that doesn't.
- The compiled binary is checked in a pseudo terminal for `--mode plan`, Shift+Tab, the skip all warning, the flag clash, and a `skip_all` settings value being ignored.

### Changed

- Bare `pk` and `pk __tui-demo` now refuse to start when stdin or stdout is not a terminal, or `TERM` is `dumb`. They print `pk: interactive mode needs a terminal.` and suggest `pk -p "<prompt>"`, then exit with code 2. Bare `pk` in a real terminal still says interactive mode is not built yet.
- `bun run check` now also runs `bun run schemas --check`, which fails when `schemas/settings.schema.json` no longer matches the settings schema.
- `checkStreamOrder` now accepts a tool call that started but never ended when the stream stops with reason `aborted`, because after an abort unfinished calls are dropped. Any other stop reason still reports it (spec 0002 AC-7, amended by spec 0004).
- The module boundary check now lets `provider-openai` depend on `zod` as well as `openai`, for its chunk schemas. `openai` is still allowed in no other package.
- Bare `pk` in a terminal no longer says interactive mode is not built yet: it opens the screen on the agent loop. The header always shows mode `normal` for now, whatever `permissions.mode` says, because the permission check ignores modes until #7.
- A denied tool call whose result carries your note (`denied by user (note: …)`) still shows as denied on screen and stays out of the error count. `DENIED_TEXT` moved from `@pk/tui` to `@pk/schema`.
- The module boundary check now lets `tools` depend on `zod`, for tool input schemas. `agent` still may not.
- `atomicWriteFile` and `appendJsonl` accept a file mode and a folder mode for the paths they create. `appendJsonl` now starts a new line when the file ends in a torn line from a crash, so a new record never glues onto it.
- The header and footer now show the real permission mode instead of always `normal`, and `decide` now applies modes (spec 0006).
- `permissions.mode: "skip_all"` in your user settings is ignored. pk starts in `normal` and shows the warning `permissions.mode "skip_all" in your settings is ignored. Start pk with --dangerously-skip-permissions to skip all prompts.`
- The hidden `pk __tui-demo` and `pk __tui-smoke` commands exit 2 when given `--mode` or `--dangerously-skip-permissions`, with a message saying the flags do not apply to them.
- The permission panel's keys row wraps onto a second row when the panel is too narrow, and the panel keeps one extra row for it, so opening the note field never moves the panel.
- The welcome globe and tips now stay until you send your first message, even when startup notices (such as the skip all line) are already in the transcript.
- A denied, plan blocked or not run call now shows dim with its own word (`denied`, `blocked`, `not run`), and none of them counts as an error in the header.
