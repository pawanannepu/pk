<div align="center">

<img src="site/favicon.svg" alt="pk logo" width="80" height="80">

# pk

**An open source AI coding agent for your terminal. Any model, one binary.**

[![CI](https://github.com/pawanannepu/pk/actions/workflows/ci.yml/badge.svg)](https://github.com/pawanannepu/pk/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/pawanannepu/pk?sort=semver&label=release)](https://github.com/pawanannepu/pk/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platforms: macOS, Linux, WSL 2](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20WSL%202-lightgrey.svg)](#platforms)

[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [Website](https://pawanannepu.github.io/pk/) · [Changelog](CHANGELOG.md)

<br>

<a href="https://pawanannepu.github.io/pk/demo/pk-cli.mp4"><img src="demo-mp4/pk-cli-preview.webp" width="100%" alt="pk in a terminal: first run setup picks a provider and a model, then pk builds an expense tracker app from one prompt, showing each file it writes as a diff, and restyles the app from a second prompt"></a>

<sub>Highlights, sped up: setup, then pk builds an expense tracker from one prompt and restyles it from a second.<br><a href="https://pawanannepu.github.io/pk/demo/pk-cli.mp4"><b>Watch the full 5 minute demo</b></a> (no sound)</sub>

</div>

<br>

pk is an AI coding agent that runs in your terminal. Open it in a project and say what you want in plain words: fix a failing test, add a feature, explain a module. pk reads the code, edits files and runs commands, and shows every change as a diff, while you decide how much it may do on its own. It works with the model you choose, from Anthropic, OpenAI or Google to a local model in Ollama, and it ships as one standalone binary for macOS and Linux.

## Highlights

- **Bring your own model.** Eleven providers are built in: Anthropic, OpenAI, Google Gemini, xAI, Mistral, DeepSeek, OpenRouter, Groq and Together AI, plus local models in Ollama and LM Studio. Any OpenAI compatible server works too, and `/model` switches models mid-chat.
- **You set the limits.** Four permission modes range from asking before every edit to an auto mode where a reviewer model approves routine work. Allow, ask and deny rules refine them, and shell commands run in an OS sandbox.
- **A full screen terminal UI.** Follow the conversation, every diff and tool call, a live context gauge, your project's files, saved chats, token counts and the session's cost.
- **Built for long sessions.** pk clears old tool output as the context window fills, summarizes the conversation before it runs out of room, and saves every session as you go. `/undo` puts files back the way they were before an earlier prompt.
- **Knows your project.** pk follows the instructions in your `PK.md` or `AGENTS.md`, keeps long-term notes, and can read web pages and search the web.
- **Scriptable.** `pk -p` runs one prompt without the screen, with JSON output, permission flags and distinct exit codes for CI.
- **Extensible.** Connect MCP servers, run hooks around tool calls, write your own slash commands in Markdown, and let pk hand work to subagents.
- **Private by design.** API keys stay in your OS keychain, and sessions, costs and logs stay on your machine. pk has no telemetry.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Usage](#usage): [keys](#keys), [slash commands](#slash-commands), [command line](#command-line), [permission modes](#permission-modes), [headless mode](#headless-mode)
- [Models and providers](#models-and-providers)
- [Configuration](#configuration)
- [Privacy and security](#privacy-and-security)
- [Platforms](#platforms)
- [Update and uninstall](#update-and-uninstall)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Install

**macOS, Linux and WSL**

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
```

**Homebrew** (macOS and Linux)

```sh
brew install pawanannepu/tap/pk
```

**Windows**

pk runs on Windows through WSL 2. In PowerShell as administrator, run this once, then restart Windows:

```powershell
wsl --install -d Ubuntu
```

Open **Ubuntu** from the Start menu, and run the install command for macOS, Linux and WSL.

<details>
<summary><b>What the install script does, and its options</b></summary>

<br>

The script finds the newest release, downloads the binary for your system and CPU, and checks it against the release's `SHA256SUMS`. If the checksum doesn't match, it installs nothing. Otherwise it puts `pk` in `~/.local/bin`, and if that folder isn't on your `PATH`, it prints the line to add to your shell profile.

| Variable         | Default            | Effect                                     |
| ---------------- | ------------------ | ------------------------------------------ |
| `PK_INSTALL_DIR` | `~/.local/bin`     | Where to put the `pk` binary               |
| `PK_VERSION`     | the latest release | A release tag to install, such as `v1.0.0` |

For example, to install a specific release:

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | PK_VERSION=v1.0.0 bash
```

To install by hand, download your platform's binary and `SHA256SUMS` from the [releases page](https://github.com/pawanannepu/pk/releases), then run:

```sh
shasum -a 256 -c SHA256SUMS --ignore-missing
chmod +x pk-darwin-arm64 && mv pk-darwin-arm64 ~/.local/bin/pk
```

On macOS, if a binary you downloaded in a browser is blocked, run `xattr -d com.apple.quarantine ~/.local/bin/pk`.

</details>

To build pk yourself, see [Development](#development).

## Quick start

**1. Start pk in your project:**

```sh
cd my-project
pk
```

The first time, pk walks you through setup: pick a provider, paste its API key, and choose a model. pk saves the key in your OS keychain (the macOS Keychain, or the Secret Service on Linux), never in a file. To run setup again, type `/setup`.

If you'd rather use an environment variable, set the provider's key, such as `ANTHROPIC_API_KEY`, before you start pk. To save a key without opening the screen, run `pk login`.

**2. Ask for something:**

```text
› find why the date parser fails on leap years and fix it
```

pk explores the code, explains what it found, and shows each edit as a diff. Press `Esc` to stop it at any point, and `Shift+Tab` to change how much it may do without asking.

## Usage

### Keys

| Key                       | Action                                   |
| ------------------------- | ---------------------------------------- |
| `Enter`                   | Send your message                        |
| `Shift+Enter` or `Ctrl+J` | Start a new line                         |
| `Up` / `Down`             | Step through the prompts you sent before |
| `Esc`                     | Stop the current reply                   |
| `Shift+Tab`               | Switch the permission mode               |
| `Ctrl+O`                  | Expand or collapse tool output           |
| `Ctrl+E` or `F3`          | Browse the project's files               |
| `Ctrl+S` or `F4`          | Browse this project's saved chats        |
| `Ctrl+B` or `F2`          | Hide or show the side panels             |
| `Page Up` / `Page Down`   | Scroll the conversation                  |
| `Ctrl+Z`                  | Suspend pk (run `fg` to come back)       |
| `Ctrl+C`                  | Quit                                     |

To select text with your terminal instead of pk, hold `Shift` (`Option` on macOS) while you drag.

### Slash commands

Type `/` in the input to see every command, including your own.

| Command                          | What it does                                                                |
| -------------------------------- | --------------------------------------------------------------------------- |
| `/model [role] [provider/model]` | Switch the main model, or set the `summarize`, `subagent` or `review` model |
| `/effort`                        | Set how hard the main model thinks: faster or smarter                       |
| `/mode`                          | Pick a permission mode                                                      |
| `/context`                       | Show what fills the context window                                          |
| `/compact`                       | Summarize older messages to free up context                                 |
| `/undo`                          | Restore the files pk changed to how they were before an earlier prompt      |
| `/resume`                        | Continue a saved session of this project                                    |
| `/clear`                         | Start a fresh conversation                                                  |
| `/cost`                          | Show tokens and cost by model, for this session and the last 30 days        |
| `/todos`                         | Show pk's to do list                                                        |
| `/image [path \| clear]`         | Attach an image to your next prompt, or list or clear attachments           |
| `/paste`                         | Attach the image on your clipboard to your next prompt                      |
| `/init`                          | Have pk write a `PK.md` for this project                                    |
| `/setup`                         | Set up a provider, its API key and the main model                           |
| `/login`, `/logout`              | Save or remove a provider's API key                                         |
| `/reset`                         | Erase pk's keys, settings, chats and costs, and start like a new install    |
| `/mcp`                           | Show the status of your MCP servers                                         |
| `/hooks`                         | List hooks, and trust this project's hooks                                  |
| `/help`                          | List every command                                                          |
| `/exit`                          | Quit (also `/quit`)                                                         |

### Command line

```sh
pk                                       # open the screen in this project
pk -c                                    # continue this project's newest session
pk --resume                              # pick a saved session to continue
pk --model anthropic/claude-sonnet-5-5   # use this model for this run only
pk --effort high                         # low, medium, high, xhigh or max
pk --mode plan                           # start in manual, accept_edits, plan or auto
pk -p "explain src/main.ts"              # run one prompt without the screen
pk login [provider]                      # save a provider's API key in the keychain
pk logout [provider]                     # remove a saved key
pk update [--check]                      # install the latest release
pk reset [--yes]                         # remove pk's saved keys, settings and data
```

Run `pk --help` for every option.

### Permission modes

The mode decides what pk may do without asking. Press `Shift+Tab` or type `/mode` to change it.

| Mode             | Runs without asking                                                                          | Asks you first                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `manual`         | Reads and read-only commands, such as `ls` and `git status`                                  | Edits, other commands and network access                                               |
| `accept_edits`   | What `manual` runs, plus edits and file commands (`mkdir`, `mv`, `rm`, …) inside the project | Edits to protected or outside paths, and other commands                                |
| `plan`           | Reads and read-only commands, then a plan for you to approve                                 | Nothing else: edits and commands wait until you approve the plan                       |
| `auto` (default) | Reads, read-only commands, edits inside the project, and what a reviewer model allows        | `ask` rules and commands outside the sandbox; the reviewer blocks what it judges risky |
| `skip_all`       | Everything but `deny` rules                                                                  | Nothing. Only with `--dangerously-skip-permissions`, for throwaway sandboxes           |

The screen starts in `auto` and `pk -p` starts in `manual`, unless you set `--mode` or `permissions.mode` in your user settings. The reviewer is the `review` model (`/model review provider/model`), which defaults to the main model. After three blocks in a row, or 20 in a session, auto mode pauses and asks you instead. A `deny` rule always wins, in every mode.

### Headless mode

`pk -p` runs one prompt without the screen and prints the answer. It never waits for a person: any action that your rules and `--allow` flags don't permit is denied.

```sh
pk -p "explain src/main.ts"
echo "explain src/main.ts" | pk -p
pk -p "add a test for the empty input case" --allow "bash(bun test:*)" --max-turns 30 --output-format json
```

With `--output-format json`, pk prints one result object, described by [schemas/headless-result.schema.json](schemas/headless-result.schema.json):

```json
{
	"v": 1,
	"status": "done",
	"result": "src/main.ts parses the flags, loads settings, then starts the screen or runs one prompt.",
	"sessionId": "ses_01M9JNH0M5446TM7DSPJGA6E86",
	"model": { "provider": "anthropic", "model": "claude-sonnet-5-5" },
	"turns": 1,
	"usage": {
		"inputTokens": 4210,
		"cacheReadTokens": 0,
		"cacheWriteTokens": 0,
		"outputTokens": 38
	},
	"cost": { "knownMicroUsd": 8800, "unknownCalls": 0 },
	"durationMs": 2140,
	"filesChanged": [],
	"permissionDenials": 0
}
```

| Exit code | Meaning                  |
| --------- | ------------------------ |
| `0`       | Done                     |
| `1`       | Error                    |
| `2`       | Usage error              |
| `3`       | Stopped at `--max-turns` |
| `4`       | An action was denied     |
| `124`     | Stopped at `--timeout`   |

## Models and providers

| Provider      | ID           | Key variable             |
| ------------- | ------------ | ------------------------ |
| Anthropic     | `anthropic`  | `ANTHROPIC_API_KEY`      |
| OpenAI        | `openai`     | `OPENAI_API_KEY`         |
| Google Gemini | `gemini`     | `GEMINI_API_KEY`         |
| xAI           | `xai`        | `XAI_API_KEY`            |
| Mistral       | `mistral`    | `MISTRAL_API_KEY`        |
| DeepSeek      | `deepseek`   | `DEEPSEEK_API_KEY`       |
| OpenRouter    | `openrouter` | `OPENROUTER_API_KEY`     |
| Groq          | `groq`       | `GROQ_API_KEY`           |
| Together AI   | `together`   | `TOGETHER_API_KEY`       |
| Ollama        | `ollama`     | None (`localhost:11434`) |
| LM Studio     | `lmstudio`   | None (`localhost:1234`)  |

Models are named `provider/model`, such as `anthropic/claude-sonnet-5-5`. OpenRouter models keep OpenRouter's own ID, such as `openrouter/anthropic/claude-sonnet-5.5`. Choose one with `/model`, with `--model` for a single run, or with `model.main` in your settings.

pk lists the models your key can use, with each model's context window and price per million tokens, from the provider's own model list. For OpenAI and xAI, whose lists leave the window out, pk reads it from OpenRouter's public model list. When pk can't learn a model's window, as with most local models, it shows the window as unknown (`?`) instead of guessing. To give it, add the model to your settings:

```json
{
	"models": {
		"ollama/qwen3-coder": { "contextWindow": 32768 }
	}
}
```

To add any other OpenAI compatible server, define it in your user settings:

```json
{
	"providers": {
		"mybox": { "api": "openai_chat", "baseURL": "http://10.0.0.5:8000/v1" }
	},
	"model": { "main": "mybox/qwen3-coder" }
}
```

## Configuration

pk reads settings from these files, in order, with later files taking precedence:

1. Your user settings: `~/.pk/settings.json` on macOS, `~/.config/pk/settings.json` on Linux
2. `.pk/settings.json` in the project, which you share with your team
3. `.pk/settings.local.json` in the project, which is yours alone

Command line flags override all three. For safety, some keys are read only from your user settings: `providers`, `mcpServers`, `sandbox`, `update`, `web`, `ui`, and the `mode` and `allow` parts of `permissions`. The full format is published as a JSON Schema in [schemas/settings.schema.json](schemas/settings.schema.json), so your editor can complete and check it. For example:

```json
{
	"$schema": "https://raw.githubusercontent.com/pawanannepu/pk/main/schemas/settings.schema.json",
	"model": {
		"main": "anthropic/claude-sonnet-5-5",
		"review": "anthropic/claude-haiku-5-5"
	},
	"permissions": {
		"mode": "auto",
		"allow": ["bash(bun test:*)"],
		"deny": ["bash(git push:*)", "edit_file(.env*)"]
	}
}
```

A rule is a tool name, optionally with a pattern: `*` matches within a path segment, `**` matches across folders, and a trailing `:*` matches a command with any arguments.

<details>
<summary><b>Project instructions: <code>PK.md</code></b></summary>

<br>

pk follows instructions from Markdown files, from the most general to the most specific:

1. `PK.md` in your user config folder (`~/.pk` on macOS, `~/.config/pk` on Linux), for every project
2. `PK.md` in the project root, or `AGENTS.md` when there's no `PK.md`
3. The same file in each folder between the project root and the folder where you started pk

To have pk write a `PK.md` for your project, type `/init`.

</details>

<details>
<summary><b>Custom slash commands</b></summary>

<br>

A Markdown file in `.pk/commands/` (for the project) or in the `commands` folder of your user config folder (for you) becomes a slash command. The file name is the command's name, and a file in a subfolder, such as `git/review.md`, becomes `/git:review`. In the prompt, `$ARGUMENTS` is everything typed after the command, and `$1` to `$9` are single words.

For example, `.pk/commands/review.md`:

```markdown
---

## description: review the staged changes

Review the staged diff for bugs, missing tests and unclear names. Focus on $ARGUMENTS.
```

Then type `/review error handling`.

</details>

<details>
<summary><b>MCP servers</b></summary>

<br>

pk can call the tools of [Model Context Protocol](https://modelcontextprotocol.io) servers, started as a local command or reached over HTTP. Add them to your user settings:

```json
{
	"mcpServers": {
		"local-tools": { "command": "npx", "args": ["-y", "PACKAGE_NAME"] },
		"remote-tools": { "url": "https://SERVER_HOST/mcp" }
	}
}
```

Replace `PACKAGE_NAME` with the server's package, and `SERVER_HOST` with the server's address. To see whether each server connected, type `/mcp`.

</details>

<details>
<summary><b>Hooks</b></summary>

<br>

Hooks run your own shell commands before and after tool calls (`beforeTool`, `afterTool`) and at session events (`sessionStart`, `turnEnd`). Hooks defined in a project's settings stay off until you trust them with `/hooks`. For the format, see [spec 0034](docs/specs/0034-hooks.md).

</details>

<details>
<summary><b>Command sandbox</b></summary>

<br>

Shell commands run in an OS sandbox by default: `sandbox-exec` on macOS, and `bwrap` (bubblewrap) on Linux. A sandboxed command can read your files, but it can write only inside the project and temporary folders, and it has no network. When a command needs more, pk asks before it runs it outside the sandbox.

To change the sandbox, use these keys in your user settings:

| Key                  | Effect                                                   |
| -------------------- | -------------------------------------------------------- |
| `sandbox.network`    | `true` lets sandboxed commands use the network           |
| `sandbox.allowWrite` | More folders commands may write to, such as `["~/.npm"]` |
| `sandbox.enabled`    | `false` turns the sandbox off                            |

On Linux without `bwrap`, commands run unsandboxed, and pk says so when it starts.

</details>

## Privacy and security

- **Keys.** pk keeps API keys in your OS keychain, or reads them from environment variables. Keys never appear in the files pk writes, its logs, saved sessions, error messages or headless output, and pk redacts them from shell output.
- **Your data stays local.** Sessions, cost records, logs and memory notes live in `~/.pk` on macOS, or in `~/.config/pk`, `~/.local/state/pk` and `~/.cache/pk` on Linux.
- **No telemetry.** pk connects to your model providers, to GitHub once a day to check for a new release (turn it off with `"update": { "check": false }`), and to OpenRouter's public model list, without any key, to learn model prices and context windows. It also connects to the MCP servers you configure, and to web pages only when you or the model ask for them.

## Platforms

| System  | CPU                  | Minimum                                                  |
| ------- | -------------------- | -------------------------------------------------------- |
| macOS   | Apple silicon, Intel | macOS 13                                                 |
| Linux   | x64, arm64           | glibc 2.35 (Ubuntu 22.04, Debian 12, Fedora 36 or newer) |
| Windows | x64, arm64           | Through WSL 2                                            |

Native Windows and musl based Linux distributions, such as Alpine, aren't supported.

## Update and uninstall

pk checks for a new release once a day and tells you when one is out.

| Installed with | Update            | Uninstall            |
| -------------- | ----------------- | -------------------- |
| Install script | `pk update`       | `rm ~/.local/bin/pk` |
| Homebrew       | `brew upgrade pk` | `brew uninstall pk`  |

Uninstalling removes only the `pk` binary. Your saved API keys stay in your keychain, and your settings (including the model you picked), chats and caches stay in pk's data folders, so a later install picks them up again. To remove all of that too, run this before you uninstall:

```sh
pk reset
```

`pk reset` lists what it removes and asks you to type `yes`. It removes every key and sign-in that pk saved in your keychain, pk's data folders, and the current project's `.pk/settings.local.json`. To skip the question, for example in a script, add `--yes`. Keys you set as environment variables, such as `OPENROUTER_API_KEY`, stay in your shell profile, and `pk reset` names any that are still set.

Inside pk, `/reset` removes the same things after you type `yes`, then restarts pk on first-run setup.

## Development

pk is written in TypeScript and runs on [Bun](https://bun.sh) 1.4.4, which compiles it into one standalone binary. The terminal UI uses [OpenTUI](https://github.com/anomalyco/opentui) with Solid.

```sh
git clone https://github.com/pawanannepu/pk.git
cd pk
bun install --frozen-lockfile
bun run dev        # run pk from source
bun run check      # lint, type check, module boundaries, schemas and tests
bun run build      # compile a standalone binary into dist/
bun run test:e2e --binary dist/pk-darwin-arm64   # drive the binary in a real terminal
```

<details>
<summary><b>Project layout</b></summary>

<br>

pk is one process split into packages under `packages/`. The core packages emit one typed event stream that the terminal UI, headless mode and tests all read.

| Package              | Role                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------- |
| `cli`                | The `pk` binary: command line, wiring, and the provider and model registry             |
| `agent`              | The agent loop, context assembly, sessions and compaction                              |
| `tui`                | The full screen terminal UI                                                            |
| `headless`           | The `pk -p` runner and its text and JSON output                                        |
| `provider`           | The provider interface, retry policy, model catalog and a scripted fake for tests      |
| `provider-anthropic` | The native Anthropic Messages API adapter                                              |
| `provider-openai`    | The OpenAI compatible adapter (OpenAI, OpenRouter, Groq, Ollama, LM Studio and others) |
| `provider-gemini`    | The native Gemini API adapter                                                          |
| `tools`              | The built in tools: files, shell, search, to do list, memory, web fetch and web search |
| `permissions`        | Permission modes, rules and the decision function                                      |
| `mcp`                | The MCP client, over stdio and HTTP                                                    |
| `schema`             | The shared Zod schemas, including the event stream                                     |
| `env`                | Data folders, crash safe writes, logging and secret redaction                          |
| `bench`              | pk-bench, which runs pk on graded tasks and reports pass rate, cost and turns          |

Design decisions live in [docs/specs](docs/specs/), the terminal UI's design in [docs/design.md](docs/design.md), and the roadmap in [docs/scope](docs/scope/index.md).

</details>

## Contributing

Contributions are welcome. To report a bug or suggest an idea, [open an issue](https://github.com/pawanannepu/pk/issues).

- **Before you start:** read [AGENTS.md](AGENTS.md) for the project's rules and commands. Design decisions live in [docs/specs](docs/specs/).
- **When it's ready:** a change is ready for review when `bun run check` passes.
- **Clean room:** pk is built clean room, and every change must follow [CLEAN_ROOM.md](CLEAN_ROOM.md).

## License

[MIT](LICENSE). Third party licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
