<div align="center">

<img src="site/favicon.svg" alt="pk" width="72" height="72">

# pk

**An open source AI coding agent for your terminal. Any model, one binary.**

[Documentation](https://pawanannepu.github.io/pk/) ·
[Releases](https://github.com/pawanannepu/pk/releases) ·
[Changelog](CHANGELOG.md)

[![CI](https://github.com/pawanannepu/pk/actions/workflows/ci.yml/badge.svg)](https://github.com/pawanannepu/pk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/pawanannepu/pk?sort=semver)](https://github.com/pawanannepu/pk/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>

pk reads your project, edits files and runs commands, and it **asks before it does anything risky**. Tell it what you want in plain words: find a bug, write a feature, explain a module, get a failing test passing.

- **Bring your own model.** Anthropic, OpenAI, Gemini, xAI, Mistral, DeepSeek, OpenRouter, Groq and Together, a local model in Ollama or LM Studio, or any OpenAI compatible server.
- **One standalone binary.** No Node, Python or other runtime to install.
- **You stay in control.** Five permission modes, from asking before every edit to running freely inside a sandbox.
- **Scriptable.** `pk -p` runs one prompt without the screen, with JSON output and clear exit codes for CI.

## Install

**macOS, Linux and WSL (recommended)**

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
```

**Homebrew** (macOS and Linux)

```sh
brew install pawanannepu/tap/pk
```

**Windows**

pk runs on Windows through WSL 2. In PowerShell as administrator, run this once and restart Windows:

```powershell
wsl --install -d Ubuntu
```

Then open **Ubuntu** from the Start menu and run the install command:

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
```

<details>
<summary>What the install script does, and its options</summary>

<br>

The script finds the newest release, downloads the binary for your system and CPU, and checks it against the release's `SHA256SUMS`. If the checksum does not match, it installs nothing. Otherwise it puts `pk` in `~/.local/bin`, and if that folder is not on your `PATH`, it prints the line to add to your shell profile.

| Variable         | Default            | Effect                                     |
| ---------------- | ------------------ | ------------------------------------------ |
| `PK_INSTALL_DIR` | `~/.local/bin`     | Where to put the `pk` binary               |
| `PK_VERSION`     | the latest release | A release tag to install, such as `v1.0.0` |

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | PK_VERSION=v1.0.0 bash
```

To install by hand, download your platform's binary and `SHA256SUMS` from the [releases page](https://github.com/pawanannepu/pk/releases), then:

```sh
shasum -a 256 -c SHA256SUMS --ignore-missing
chmod +x pk-darwin-arm64 && mv pk-darwin-arm64 ~/.local/bin/pk
```

On macOS, if a binary you downloaded in a browser is blocked, run `xattr -d com.apple.quarantine ~/.local/bin/pk`.

</details>

## Quick start

**1. Add a key** for any provider. pk keeps it in your system keychain (the macOS Keychain, or the Secret Service on Linux), never in a file:

```sh
pk login
```

Or set the provider's environment variable instead, such as `ANTHROPIC_API_KEY`.

**2. Start pk** in your project:

```sh
cd my-project
pk
```

**3. Ask for something:**

```text
> find why the date parser fails on leap years and fix it
```

pk searches the code, explains what it found, shows each edit as a diff, and asks before it changes a file or runs a command.

## Usage

### Keys and slash commands

| Key or command      | What it does                                             |
| ------------------- | -------------------------------------------------------- |
| `Shift+Tab`         | Switch permission mode                                   |
| `Esc`               | Stop the current reply                                   |
| `/model`            | Pick a model                                             |
| `/effort`           | Set how hard the model thinks                            |
| `/resume`           | Reopen an earlier session                                |
| `/compact`          | Summarize a long conversation to free up context         |
| `/undo`             | Restore the files pk changed to before an earlier prompt |
| `/cost`             | Show what this session has spent                         |
| `/clear`            | Start a fresh conversation                               |
| `/help`             | List every command                                       |
| `/exit` or `Ctrl+C` | Quit                                                     |

### Command line

```sh
pk                                       # open the interactive screen
pk -c                                    # continue this project's newest session
pk --resume                              # pick a session to resume
pk --model anthropic/claude-sonnet-5-5   # use this model for this run
pk --effort high                         # low, medium, high, xhigh or max
pk --mode plan                           # start in a permission mode
pk login [provider]                      # save a provider's API key
pk logout <provider>                     # remove a saved key
pk update                                # install the latest release
```

Run `pk --help` for the full list.

### Permission modes

| Mode               | Behavior                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `manual` (default) | Asks before edits and most commands                                                       |
| `accept_edits`     | Edits project files without asking                                                        |
| `plan`             | Explores and presents a plan before editing                                               |
| `auto`             | Runs what it judges lower risk, blocks the rest, rarely asks                              |
| `skip_all`         | Runs everything without asking. Only with `--dangerously-skip-permissions`, for sandboxes |

### Headless mode

`pk -p` runs one prompt without the screen and prints the answer. It never waits for a person: any action your rules or `--allow` do not permit is denied.

```sh
pk -p "add a test for the empty input case" --allow "bash(bun test)" --output-format json
echo "explain src/main.ts" | pk -p
```

| Exit code | Meaning                  |
| --------- | ------------------------ |
| `0`       | Done                     |
| `1`       | Error                    |
| `2`       | Usage error              |
| `3`       | Stopped at `--max-turns` |
| `4`       | An action was denied     |
| `124`     | Stopped at `--timeout`   |

The JSON output is described by [schemas/headless-result.schema.json](schemas/headless-result.schema.json).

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

Models are named `provider/model`, for example `anthropic/claude-sonnet-5-5`. Choose one with `/model`, with `--model` for a single run, or in your settings.

## Configuration

pk reads settings from these files, in order, with later ones taking precedence:

1. Your user settings: `~/.pk/settings.json` on macOS, `~/.config/pk/settings.json` on Linux
2. `.pk/settings.json` in the project (shared with your team)
3. `.pk/settings.local.json` in the project (yours only)

Command line flags override all three. For example, to add any OpenAI compatible server:

```json
{
	"providers": {
		"mybox": { "api": "openai_chat", "baseURL": "http://10.0.0.5:8000/v1" }
	},
	"model": { "main": "mybox/qwen3-coder" }
}
```

The full format is published as a JSON Schema in [schemas/settings.schema.json](schemas/settings.schema.json), so your editor can complete and check it.

## Platforms

| System  | CPU                  | Minimum                                                  |
| ------- | -------------------- | -------------------------------------------------------- |
| macOS   | Apple silicon, Intel | macOS 13                                                 |
| Linux   | x64, arm64           | glibc 2.35 (Ubuntu 22.04, Debian 12, Fedora 36 or newer) |
| Windows | x64, arm64           | Through WSL 2                                            |

Native Windows and musl based Linux distributions (such as Alpine) are not supported.

## Update and uninstall

pk checks for a new release once a day and tells you when one is out.

| Installed with | Update            | Uninstall            |
| -------------- | ----------------- | -------------------- |
| Install script | `pk update`       | `rm ~/.local/bin/pk` |
| Homebrew       | `brew upgrade pk` | `brew uninstall pk`  |

Uninstalling removes only the `pk` binary. Your saved API keys stay in your keychain, and your settings (including the model you picked), chats and caches stay in `~/.pk` on macOS, or in `~/.config/pk`, `~/.local/state/pk` and `~/.cache/pk` on Linux. A later install picks them up again.

To remove all of that too, run the following command before you uninstall:

```sh
pk reset
```

`pk reset` lists what it removes and asks you to type `yes`. It removes every key and sign in pk saved in your keychain, pk's data folders, and the current project's `.pk/settings.local.json`. To skip the question, for example in a script, add `--yes`. Keys you set as environment variables, such as `OPENROUTER_API_KEY`, stay in your shell profile; `pk reset` names any that are still set.

## Building from source

Requires [Bun](https://bun.sh) 1.4.4.

```sh
git clone https://github.com/pawanannepu/pk.git
cd pk
bun install --frozen-lockfile
bun run dev        # run pk from source
bun run build      # compile a standalone binary into dist/
bun run check      # lint, type check, boundary check and tests
```

## Contributing

Contributions are welcome.

- **Before you start:** read [AGENTS.md](AGENTS.md) for the project's rules. Design decisions live in [docs/specs](docs/specs/).
- **When it's ready:** a change is ready for review when `bun run check` passes.
- **Clean room:** pk is built clean room, and every change must follow [CLEAN_ROOM.md](CLEAN_ROOM.md).

## License

[MIT](LICENSE). Third party licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
