# pk architecture

pk is an AI coding agent that runs in your terminal. You type a request, an AI model decides what to do, and pk reads files, edits files and runs commands for it, asking for your permission when needed.

This file explains how the code works in simple words. For the full design decisions, see [docs/specs/](docs/specs/).

- [1. The big idea](#1-the-big-idea)
- [2. Tech stack](#2-tech-stack)
- [3. How the code is organized](#3-how-the-code-is-organized)
- [4. Architecture map](#4-architecture-map)
- [5. Flow of the whole app](#5-flow-of-the-whole-app)
- [6. Where data is stored](#6-where-data-is-stored)
- [7. One feature, step by step: editing a file](#7-one-feature-step-by-step-editing-a-file)
- [8. AI providers: 3 adapters, 11 providers](#8-ai-providers-3-adapters-11-providers)

## 1. The big idea

pk is a loop:

1. Send the conversation to an AI model.
2. The model replies with text, tool calls, or both. A tool call is a request like "read this file" or "run this command".
3. If there are tool calls, pk runs them and adds the results to the conversation. Then it goes back to step 1.
4. If there are no tool calls, the work is done.

Everything that happens in the loop is sent out as a small **event**, such as "some text arrived" or "a tool finished". The screen only reads these events and draws them. So the loop does not know how the screen works, and the same loop also runs without a screen.

## 2. Tech stack

| Part                        | What pk uses                              | Why it is there                                                          |
| --------------------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| Language                    | TypeScript 7                              | All the code                                                             |
| Runtime and package manager | Bun 1.4.4                                 | Runs the code, installs packages, runs tests, and builds one binary file |
| Terminal screen             | OpenTUI 0.9.7 and Solid 1.9               | OpenTUI draws in the terminal. Solid updates the parts that changed      |
| Data checking               | Zod 4                                     | Checks data from outside: files, model replies, settings                 |
| Command line                | commander                                 | Reads commands and flags like `pk login` and `pk -p`                     |
| AI models                   | `openai` and `@anthropic-ai/sdk` packages | Talk to the model APIs. Gemini uses plain `fetch`                        |
| Code quality                | Biome, lefthook                           | Biome formats and lints. lefthook runs checks before each commit         |
| CI                          | GitHub Actions                            | Tests, builds and releases                                               |

There is no web server and no database. pk is one program that saves plain files on your computer.

## 3. How the code is organized

This is one repo with many small packages (a Bun workspace).

```text
pk/
├── packages/     all the app code (see the table below)
├── scripts/      build, release, type check and boundary check scripts
├── schemas/      JSON schemas for settings and headless output
├── docs/         specs, scope, design and test checklists
├── bench/        config for the benchmark
├── site/         the project web page
├── demo-mp4/     the demo video
└── install.sh    the install script
```

| Package                                            | Its job                                                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [cli](packages/cli/)                               | The start point. Reads flags, loads settings, creates every part and connects them             |
| [tui](packages/tui/)                               | The full screen terminal UI                                                                    |
| [headless](packages/headless/)                     | Runs one prompt with no screen (`pk -p "..."`)                                                 |
| [agent](packages/agent/)                           | The main loop. The heart of pk                                                                 |
| [permissions](packages/permissions/)               | Decides if a tool call is allowed, blocked, or must be asked about                             |
| [tools](packages/tools/)                           | The built in tools: read, write, edit, search, bash, web, memory, to do list                   |
| [mcp](packages/mcp/)                               | Connects to outside MCP servers and turns their tools into pk tools                            |
| [provider](packages/provider/)                     | The common shape of every AI provider, plus retry, timeouts and a fake provider for tests      |
| [provider-openai](packages/provider-openai/)       | Talks to OpenAI and every service with the same API style, such as Groq, OpenRouter and Ollama |
| [provider-anthropic](packages/provider-anthropic/) | Talks to Anthropic                                                                             |
| [provider-gemini](packages/provider-gemini/)       | Talks to Gemini                                                                                |
| [env](packages/env/)                               | Shared helpers: file paths, settings, safe file writes, logs, hiding secrets                   |
| [schema](packages/schema/)                         | The shared data shapes, including the list of all events                                       |
| [bench](packages/bench/)                           | Measures how well pk does on tasks. Not part of the app                                        |

In each package, the code is in `src/`, tests sit next to the code as `*.test.ts`, and `src/index.ts` lists what other packages may use.

## 4. Architecture map

An arrow means "uses".

```mermaid
flowchart TD
    cli["cli<br/>starts and connects everything"]
    tui["tui<br/>full screen"]
    headless["headless<br/>no screen"]
    agent["agent<br/>the main loop"]
    permissions["permissions"]
    tools["tools"]
    mcp["mcp"]
    provider["provider<br/>common interface"]
    adapters["provider-openai<br/>provider-anthropic<br/>provider-gemini"]
    base["schema and env<br/>shared by all"]

    cli --> tui
    cli --> headless
    cli --> agent
    cli --> mcp
    cli --> adapters
    tui --> agent
    agent --> permissions
    agent --> tools
    agent --> provider
    mcp --> tools
    adapters --> provider
    permissions --> base
    tools --> base
    provider --> base
```

To keep the map readable, it leaves out some arrows from `cli` and to `schema` and `env`.

Three rules keep the parts separate. [check-boundaries.ts](scripts/check-boundaries.ts) checks the imports:

- **Only `cli` connects the parts.** `agent` is handed a provider, a list of tools and file access. It does not create them.
- **Each vendor's code stays in its own package.** An SDK is used only in its own provider package, so `agent` never sees OpenAI or Anthropic types.
- **Only `tui` draws the screen.** OpenTUI and Solid are not allowed anywhere else.

## 5. Flow of the whole app

### Starting pk

1. [main.ts](packages/cli/src/main.ts) calls `main()` in [program.ts](packages/cli/src/program.ts), which reads the command and flags.
2. pk loads the settings, hooks, MCP servers, project instructions (`PK.md` or `AGENTS.md`), API keys, model list and saved memory notes.
3. `prepareSession()` in [session-setup.ts](packages/cli/src/session-setup.ts) picks the AI provider, builds the tool list, and creates the session with `createAgentSession()`.
4. `startTui()` opens the screen. With `pk -p`, `runHeadless()` runs instead.

### From your prompt to the answer

```mermaid
sequenceDiagram
    actor You
    participant Screen as tui
    participant Agent as agent
    participant AI as provider
    participant Perm as permissions
    participant Tool as tools

    You->>Screen: type a prompt
    Screen->>Agent: submit(text)
    loop until the model asks for no more tools
        Agent->>AI: conversation and tool list
        AI-->>Agent: reply, piece by piece
        Agent-->>Screen: text events
        opt the reply has tool calls
            Agent->>Perm: may this run?
            Perm-->>Agent: allow, ask, review or block
            Agent->>Tool: run it (if allowed)
            Tool-->>Agent: result
            Agent-->>Screen: tool result event
        end
    end
    Agent-->>Screen: turn_end event
```

The same flow in words:

1. **Input.** [shell.tsx](packages/tui/src/shell.tsx) takes your text. If it is a slash command like `/model`, the screen runs that command. Otherwise it calls `session.submit(text)`.
2. **Start of a turn.** The loop in [session.ts](packages/agent/src/session.ts) adds your message to the conversation. If a turn is already running, your prompt waits in a queue.
3. **Ask the model.** `runTurn()` sends the system prompt, the conversation and the tool list to the provider. The provider package changes this into the vendor's format, and changes the reply back into pk's own format.
4. **Run the tools.** `runCall()` checks the input, checks permission, runs the tool and keeps the result.
5. **Repeat.** The results go back to the model. This goes on until the model stops asking for tools, you stop it, you deny a call without a note, an error happens, or it reaches the limit (50 model calls by default).
6. **Output.** Each event goes to two places: first to the session file writer, then to the screen. In the screen, [store.ts](packages/tui/src/hud/store.ts) collects events in short batches and [reduce.ts](packages/tui/src/hud/reduce.ts) turns them into the state that is drawn.

When the conversation gets close to the model's size limit, pk replaces the older messages with a short summary. This is in [compaction.ts](packages/agent/src/compaction.ts).

## 6. Where data is stored

On macOS everything is in `~/.pk`. On Linux it is split between the normal config, state and cache folders. Setting `PK_HOME` puts it all in one folder of your choice.

| Data             | Where                                                                 |
| ---------------- | --------------------------------------------------------------------- |
| Your settings    | `settings.json` in the config folder                                  |
| Project settings | `.pk/settings.json` and `.pk/settings.local.json` in the project      |
| Saved chats      | `sessions/`, one folder for each project                              |
| Cost records     | `costs/`                                                              |
| Prompt history   | `history.jsonl`                                                       |
| Memory notes     | `memory/`                                                             |
| Logs             | `logs/`                                                               |
| API keys         | The system keychain, or environment variables. Not in the files above |

Settings are read in this order, and later ones win: your settings, project settings, local project settings, command line flags.

## 7. One feature, step by step: editing a file

Say you type: "Rename `foo` to `bar` in `app.ts`". The model first reads the file with `read_file`, then calls `edit_file`. This is what happens for the edit:

| Step | What happens                                                                                                                                                 | Code                                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 1    | The model's reply has an `edit_file` call with the path, the old text and the new text                                                                       | `runTurn()` in [session.ts](packages/agent/src/session.ts)                                                              |
| 2    | pk finds the tool and checks the input. Bad input goes back to the model as an error, and you are not asked                                                  | `runCall()` in [session.ts](packages/agent/src/session.ts), `validate()` in [tool.ts](packages/tools/src/tool.ts)       |
| 3    | pk decides if the edit may run (see the modes below)                                                                                                         | `decide()` in [decide.ts](packages/permissions/src/decide.ts)                                                           |
| 4    | If pk must ask, it sends a `permission_request` event and waits. The screen shows a panel and sends your answer back                                         | `gate()` in [session.ts](packages/agent/src/session.ts), [permission.tsx](packages/tui/src/ui/permission.tsx)           |
| 5    | If you have set up hooks (your own scripts), they run now and can still block the edit                                                                       | [hooks.ts](packages/cli/src/hooks.ts)                                                                                   |
| 6    | The tool checks that the file was read before and has not changed since. The old text must match exactly once, unless the model asked to replace all matches | [edit-file.ts](packages/tools/src/edit-file.ts), `openForChange()` in [file-guard.ts](packages/tools/src/file-guard.ts) |
| 7    | pk keeps a copy of the old file so the edit can be undone                                                                                                    | `journalFs()` in [checkpoints.ts](packages/agent/src/checkpoints.ts)                                                    |
| 8    | pk writes the new text to a temporary file, then swaps it in. A crash cannot leave a half written file                                                       | `atomicWriteFile()` in [files.ts](packages/env/src/files.ts)                                                            |
| 9    | A `tool_result` event carries the diff, and the screen draws it                                                                                              | [transcript.tsx](packages/tui/src/ui/transcript.tsx)                                                                    |
| 10   | The result goes back to the model, which makes another call or gives its final answer                                                                        | `runTurn()` in [session.ts](packages/agent/src/session.ts)                                                              |

For step 3, the answer depends on the permission mode:

| Mode                             | What happens to a normal edit inside the project |
| -------------------------------- | ------------------------------------------------ |
| `auto` (default with the screen) | Runs without asking                              |
| `accept_edits`                   | Runs without asking                              |
| `normal` (default for `pk -p`)   | Asks you first, unless a rule already allows it  |
| `plan`                           | Blocked. The model can only read and plan        |
| `skip_all`                       | Runs without asking                              |

A deny rule in the settings always wins, in every mode. An edit outside the project, or to a protected path like `.git/`, gets more care: `normal` and `accept_edits` ask you, and `auto` asks a second AI check to approve it. With `pk -p` nobody is there to answer, so anything that must be asked is denied.

Every other tool follows the same path. Only the middle part, the tool's own work, is different.

## 8. AI providers: 3 adapters, 11 providers

A **provider** is a service that runs AI models, such as OpenAI or Groq. An **adapter** is the code that speaks one API format.

pk knows 11 providers but needs only 3 adapters, because 9 of the providers accept the same API format, the one OpenAI made popular. For those 9, only the web address and the API key change.

| Adapter                                            | API format           | Providers                                                                     |
| -------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------- |
| [provider-openai](packages/provider-openai/)       | `openai_chat`        | OpenAI, xAI, Mistral, DeepSeek, OpenRouter, Groq, Together, Ollama, LM Studio |
| [provider-anthropic](packages/provider-anthropic/) | `anthropic_messages` | Anthropic                                                                     |
| [provider-gemini](packages/provider-gemini/)       | `gemini`             | Gemini                                                                        |

Ollama and LM Studio run on your own computer, so they need no API key. The other 9 need one.

```mermaid
flowchart LR
    agent["agent<br/>the main loop"] --> wrap["retry and timeouts"]
    wrap --> openai["provider-openai"]
    wrap --> anthropic["provider-anthropic"]
    wrap --> gemini["provider-gemini"]
    openai --> nine["9 providers"]
    anthropic --> claude["Anthropic"]
    gemini --> google["Gemini"]
```

How pk picks one, for a model named `groq/<model>`:

1. The part before the first `/` is the provider: `groq`.
2. `providerFor()` in [providers.ts](packages/cli/src/providers.ts) looks for `groq` in your settings, then in the built in list in [catalog.ts](packages/provider/src/catalog.ts). It finds the API format, the web address and the name of the key.
3. The API format decides the adapter. Here it is `openai_chat`, so pk uses `provider-openai`.
4. pk wraps the adapter with timeouts and retries, so all providers handle a slow or failed call in the same way.

Every adapter does the same three jobs:

1. **Request:** change pk's conversation and tool list into the vendor's format (`request.ts`).
2. **Reply:** change the vendor's stream into pk's own events, such as `text_delta` and `tool_call_start` (`stream-map.ts`).
3. **Errors:** change the vendor's errors into pk's own error codes, such as `provider.rate_limited` (`errors.ts`).

So the main loop works the same with every provider.

To add another service that uses one of these 3 formats, you only add it under `providers` in your own settings file. New code is needed only for a new API format.
