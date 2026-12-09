# pk

pk is an open source AI coding agent for the terminal. Ask it in plain words to understand, write, change, run or check code in your current project. It reads files, edits them, runs commands and asks before doing anything risky. It works with any model provider: Anthropic, OpenAI, Gemini, xAI, Mistral, DeepSeek, OpenRouter, Groq, Together, or a local server such as Ollama or LM Studio.

pk ships as one standalone binary with no runtime to install.

- License: [MIT](LICENSE)
- Built clean room: see [CLEAN_ROOM.md](CLEAN_ROOM.md)

## Supported platforms

| System | CPUs                               | Minimum                                                  |
| ------ | ---------------------------------- | -------------------------------------------------------- |
| macOS  | Apple silicon (arm64), Intel (x64) | macOS 13                                                 |
| Linux  | x64, arm64                         | glibc 2.35 (Ubuntu 22.04, Debian 12, Fedora 36 or newer) |

Windows is supported through WSL 2. Native Windows and musl based Linux (such as Alpine) are not supported.

## Install

Docs: [pawanannepu.github.io/pk](https://pawanannepu.github.io/pk/)

**Native install (recommended)**, on macOS, Linux and WSL:

```sh
curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
```

**Homebrew**, on macOS and Linux:

```sh
brew install pawanannepu/tap/pk
```

**Windows**: pk has no native Windows build. Install WSL (`wsl --install` in PowerShell as administrator), open Ubuntu, and use the native install command.

The install script picks the binary for your machine, checks its SHA 256 checksum against the release's `SHA256SUMS`, and installs `pk` into `~/.local/bin`. You can change it with these variables:

- `PK_INSTALL_DIR=/usr/local/bin` installs somewhere else.
- `PK_VERSION=v0.1.0` installs a given release instead of the latest.

If `~/.local/bin` is not on your `PATH`, the script prints the line to add to your shell profile.

You can also download a binary from the releases page yourself, check it with `shasum -a 256 -c SHA256SUMS --ignore-missing`, make it executable and put it on your `PATH`. On macOS, if the release is not signed yet, clear the download quarantine with `xattr -d com.apple.quarantine pk`.

## Sign in

pk needs an API key for at least one provider. Either sign in once:

```sh
pk login            # pick a provider and paste a key; it is kept in your system keychain
```

or set the provider's key in your environment:

```sh
export ANTHROPIC_API_KEY=...   # or OPENAI_API_KEY, GEMINI_API_KEY, XAI_API_KEY, MISTRAL_API_KEY,
                               # DEEPSEEK_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, TOGETHER_API_KEY
```

Local servers (Ollama on port 11434, LM Studio on port 1234) need no key. `pk logout` removes a saved key.

## Your first task

```sh
cd your-project
pk
```

Type what you want, for example `find why the date parser fails on leap years and fix it`, and press Enter. pk explores the code, proposes changes and asks before it edits files or runs commands. Useful keys and commands:

- `Shift+Tab` switches permission mode: `normal` (ask before edits and commands), `accept_edits` (edit without asking) and `plan` (read only).
- `Esc` stops the current reply. `Ctrl+C` or `/exit` quits.
- `/help` lists every command. `/model` switches models, `/cost` shows what you spent, `/compact` summarizes a long conversation, `/resume` reopens an earlier session, `/clear` starts over.

## Models and providers

Choose the main model with `/model`, with `pk --model anthropic/claude-sonnet-5-5` for one run, or in your settings:

```json
{
	"model": { "main": "openai/gpt-5.2" }
}
```

Settings live in `~/.pk/settings.json` on macOS and `~/.config/pk/settings.json` on Linux. A project can add `.pk/settings.json` (shared) and `.pk/settings.local.json` (yours only). Any OpenAI compatible server can be added under `providers`:

```json
{
	"providers": {
		"mybox": { "api": "openai_chat", "baseURL": "http://10.0.0.5:8000/v1" }
	},
	"model": { "main": "mybox/qwen3-coder" }
}
```

The full settings format is published as a JSON Schema in [schemas/settings.schema.json](schemas/settings.schema.json).

## Headless mode

Run one prompt without the screen, for scripts and CI:

```sh
pk -p "add a test for the empty input case" --allow "bash(bun test)" --output-format json
echo "explain src/main.ts" | pk -p
```

Headless runs never wait for a person: anything not allowed by your rules or `--allow` is denied. `--max-turns` and `--timeout` bound the run. The JSON output format is described in [schemas/headless-result.schema.json](schemas/headless-result.schema.json). Exit codes: 0 done, 1 error, 2 usage error, 3 turn limit, 4 denied, 124 timeout.

## Sessions

Every conversation is saved under pk's data folder. `pk -c` continues the newest session in this project; `pk --resume` lets you pick one, or `pk --resume <id>` opens one directly.

## Update and uninstall

pk checks for a new release once a day and tells you when one is out.

- Installed with the script: `pk update`
- Installed with Homebrew: `brew upgrade pk`

To uninstall, first remove saved keys with `pk logout <provider>`, then delete the binary (`rm ~/.local/bin/pk`, or `brew uninstall pk`). Settings and sessions live in `~/.pk` on macOS, and in `~/.config/pk`, `~/.local/state/pk` and `~/.cache/pk` on Linux.

## Building from source

You need [Bun](https://bun.sh) 1.4.4.

```sh
bun install --frozen-lockfile
bun run dev           # run pk from source
bun run build         # compile dist/pk-<os>-<arch>
bun run check         # lint, type check, boundaries, schemas and tests
```

`bun run bench run --pk dist/pk-darwin-arm64 --config bench/configs/sonnet.json` runs the pk-bench task suite against a model (it calls the real provider and costs money).

## Contributing

Design decisions live in [docs/specs](docs/specs/), and the plan in [docs/scope](docs/scope/). Read [AGENTS.md](AGENTS.md) for the project's rules. A change is ready when `bun run check` passes. Keep to the [clean room statement](CLEAN_ROOM.md).
