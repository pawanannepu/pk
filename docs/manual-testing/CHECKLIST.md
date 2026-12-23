# pk manual testing checklist

Go through this list top to bottom, like a new user would. Tick each box when the feature works the way it says. If something feels wrong, slow, confusing or ugly, write a short note under it and fix it later.

**Tips before you start**

- Use a small throwaway project folder (a git repo with a few files) so pk can change things safely.
- To test "first time user" steps without touching your real setup, run pk with a clean home: `PK_HOME=/tmp/pk-test pk`.
- Your settings and saved data live in `~/.pk` on macOS (`~/.config/pk` and `~/.local/state/pk` on Linux).
- Keep one model with tool support ready (an API key for Anthropic, OpenAI, Gemini, OpenRouter, or a local Ollama).

---

## 1. Install and start

- [ ] Build the binary with `bun run build` and it ends without errors.
- [ ] `pk --version` (or `pk -v`) prints the version.
- [ ] `pk --help` lists every option with a short, clear description.
- [ ] Running `pk` in a pipe (for example `pk | cat`) refuses with a clear message instead of a broken screen.
- [ ] (Later, after release) The one line install script downloads pk, checks it, and puts it in `~/.local/bin`. If that folder is not on your PATH, it tells you the line to add.

## 2. First run setup

- [x] With nothing set up, `pk` still opens the screen, says hello, and opens the setup steps on its own.
- [x] Setup shows a list of providers, each marked `key set`, `needs a key` or `no key needed`.
- [x] Picking a provider that needs a key asks for it in a hidden (masked) field.
- [x] After the key, you can pick a model from a list, or choose "Type another model name…" and type one.
- [x] After setup, your next message goes to that model and gets an answer.
- [x] Close pk and open it again: it remembers the model, and you don't need to set up again.
- [x] Pressing Esc at any setup step cancels without changing anything and tells you how to come back (`/setup`).
- [x] Sending a message before setup gives a clear error in the chat, not a crash.
- [x] `/setup` (or `/onboard`) runs the setup again any time.

## 3. The start screen and layout

- [ ] The start screen shows pk's icon (a small red terminal with a `>` prompt and a blinking `_` cursor), the round `pk` badge under it, and three tips. The top left of the header says `pk`.
- [ ] In macOS Terminal the icon is twice as big and solid, with no stripes or gaps between its rows.
- [ ] The icon goes away once you send your first message.
- [ ] In a small window (less than 48 columns, or 17 rows; 25 in macOS Terminal), you see only the `pk` badge and the tips.
- [x] The header and footer show useful info and the footer lists the keys that work.
- [x] Ctrl+B (or F2) hides and shows the side panels.
- [x] Ctrl+E moves focus to the file list; Ctrl+S moves focus to the saved chats list.
- [x] Making the window very small shows a "too small" message instead of a messed up screen. Making it big again brings everything back.
- [x] With `NO_COLOR=1 pk`, there are no colors but everything is still readable.

## 4. Logging in and API keys

- [x] `pk login` (or `/login` inside pk) asks for a provider and a key, and saves the key.
- [x] -The key is saved in the system keychain (macOS Keychain or Linux Secret Service), not in any file. Check it two ways:
  - Open the Keychain Access app and search for `pk`: the key should be there.
  - Search pk's data folder (not the source code) for the first few characters of your real key, for example `grep -r "sk-or-v1-abcd" ~/.pk`. It should find nothing.
  - Note: the source code has fake test keys like `sk-or-v1-0123456789abcdef...`. Those are on purpose and are not real keys.
- [x] A wrong looking key gets a clear message.
- [x] `pk logout` (or `/logout`) removes the saved key. After that pk asks for a key again.
- [ ] `pk reset` lists what it removes and asks you to type `yes`; anything else removes nothing. After `yes`, `brew uninstall pk` and `brew install pawanannepu/tap/pk`, pk opens on first run setup with no saved provider or model.
- [ ] `/reset` lists what it removes and asks you to type `yes`; Esc removes nothing. After `yes`, pk restarts on first run setup with no saved provider, chats or costs.
- [x] A key set in an environment variable (like `ANTHROPIC_API_KEY`) also works.
- [x] If no keychain is available, pk says so and tells you to use the environment variable instead.
- [x] The key never shows up in the chat, the logs (`--debug`), saved sessions, error messages or headless JSON.

## 5. Your first conversation

- [x] Type a question and press Enter: the answer streams in, word by word.
- [x] Ask about a file ("what does README.md say?"): pk reads the file with a tool and answers from it.
- [ ] While pk works, a busy line shows a spinner, what it is doing, time passed, tokens, `esc to interrupt`, and a quote that changes every few seconds.
- [ ] When a turn ends, a thin line shows how long it took, how many tool calls, and the cost.
- [ ] Your own messages have a tinted background so they stand out.
- [ ] Ask something that can't be done (like reading a file that doesn't exist): the error goes back to the model and the chat keeps working.

## 6. Typing and input

- [ ] Shift+Enter (or Ctrl+J, or `\` then Enter) adds a new line instead of sending.
- [ ] Pasting a big block of text works and keeps it all.
- [ ] Up arrow brings back earlier messages, even from older sessions. Down arrow goes forward again.
- [ ] Esc while the answer is streaming stops it. The chat stays usable and the model knows it was stopped.
- [ ] Esc while a command is running stops the command.
- [ ] Esc while a permission question is open cancels it.
- [ ] You can type your next message while pk is still working, and it is sent after.
- [ ] Ctrl+C quits pk cleanly and your terminal looks normal after.

## 7. How answers look

- [ ] Headings, lists, bold text and tables in answers show nicely formatted.
- [ ] Code blocks have syntax colors.
- [ ] Formatting does not flicker while the answer is still streaming.
- [ ] Each tool call shows as one short line: the tool, what it worked on, and a short result (like `+64 -2`, `exit 1` or `12 lines`).
- [ ] Ctrl+O opens and closes the full tool output.
- [ ] You can scroll up through a long chat, and it sticks to the bottom again when you scroll back down.
- [ ] You can select text in the chat and copy it.

## 8. Permissions (asking before changes)

- [ ] Ask pk to create or edit a file: it asks first, before changing anything.
- [ ] Ask pk to run a command: it asks first and shows the exact command.
- [ ] The question gives choices: yes, no, always for this session, and no with a note.
- [ ] "No" stops the turn. "No with a note" (press `e`) sends your note to the model, and it tries another way.
- [ ] "Always" for edits stops asking about edits for the rest of the session. "Always" for a command only covers that exact command.
- [ ] Shift+Tab cycles the modes. The footer shows the current mode.
- [ ] `/mode` shows the mode, and `/mode <name>` sets it.
- [ ] **Normal** mode: asks before every write and command.
- [ ] **Accept edits** mode: file edits go through without asking, commands still ask.
- [ ] **Plan** mode: pk can only read and look around. Every write and command is blocked.
- [ ] `pk --mode plan` (or `accept_edits`) starts in that mode.
- [ ] `pk --dangerously-skip-permissions` skips all questions and shows a clear red warning.
- [ ] Changing the mode while a question is open decides that question again right away.

## 9. Permission rules and risky actions

- [ ] Allow and deny rules in settings work (for example allow `bash(npm test)`, deny `bash(rm *)`).
- [ ] Deny always wins over allow.
- [ ] Rules also work on chained commands (like `npm test && rm -rf x`) and quoted ones.
- [ ] Risky commands (deleting folders, force push, and so on) always ask, even in accept edits mode.
- [ ] Writing a file outside the project always asks.
- [ ] The question says why it is asking (for example "always asks: outside the project").
- [ ] Project rules go in `.pk/settings.json`. `pk --no-project-settings` ignores them.

## 10. Editing files

- [ ] pk can create a new file and shows a colored diff of it.
- [ ] pk can edit part of a file and shows a diff with only the changed lines.
- [ ] Diffs still read fine with colors off (`+` and `-` at the start of lines).
- [ ] pk refuses to edit a file it has not read first.
- [ ] Change a file yourself after pk read it: pk notices and reads it again before editing.
- [ ] Windows style line endings and special file starts (BOM) are kept as they were.

## 11. Running commands

- [ ] pk can run a command (like `ls` or your tests) and sees the output and exit code.
- [ ] A command that runs too long is stopped with a clear "timed out" message.
- [ ] Huge output is cut short and says it was cut.
- [ ] Commands do not see your saved API keys (try asking pk to run `env`).

## 12. Command sandbox

- [ ] Commands can write inside the project folder.
- [ ] Commands cannot write outside the project (for example in your home folder) and the reason is shown.
- [ ] Commands cannot reach the internet by default (try `curl example.com`).
- [ ] When pk wants to run a command outside the sandbox, it always asks you first.
- [ ] Settings can turn the network on or add extra writable folders.

## 13. Finding things in the project

- [ ] pk can list folders.
- [ ] pk can find files by name pattern (like `**/*.ts`).
- [ ] pk can search inside files for text.
- [ ] Files in `.gitignore` (like `node_modules`) do not show up unless you ask for them.
- [ ] Search is fast in a big project, and long results are cut with a note.
- [ ] Binary files (images, etc.) are skipped in searches.

## 14. To do list

- [ ] For a task with several steps, pk makes a to do list you can see.
- [ ] Items change live from pending to in progress to done.
- [ ] `/todos` shows the current list.
- [ ] The list is still there after `/compact` and after resuming the session.

## 15. Slash commands

- [ ] Typing `/` shows a list of commands with suggestions as you type.
- [ ] `/help` lists every command with a one line description.
- [ ] An unknown command (like `/abc`) says it is unknown and is not sent to the model.
- [ ] `/clear` starts a fresh conversation.
- [ ] `/exit` quits.
- [ ] `/context` shows what fills the context window.
- [ ] `/cost` shows tokens and cost.

## 16. Project instructions (PK.md)

- [ ] `/init` asks pk to look at the project and write a useful `PK.md`.
- [ ] If `PK.md` already exists, `/init` asks before changing it.
- [ ] Rules in the project `PK.md` are followed by pk (for example "always answer in short sentences").
- [ ] A user level `PK.md` also works, and when both exist the project one wins where they disagree.
- [ ] pk knows your OS, shell, folder and date (ask it).
- [ ] Inside a git repo, pk knows the branch, changes and recent commits. Outside a repo, it doesn't mention git.
- [ ] `/context` shows which instruction files were loaded.

## 17. How pk behaves

- [ ] pk looks at the code before changing it.
- [ ] Changes are small and match the style of your code.
- [ ] After changing code, pk runs a check (tests, build) to make sure it works.
- [ ] pk does not say "done" or "fixed" when it did not check.
- [ ] pk does not commit, delete things, or touch secrets unless you ask.
- [ ] Answers are short and to the point.

## 18. Models and providers

- [ ] `/model` lets you switch to another model, and the chat history stays.
- [ ] Switching between providers mid chat works (for example Anthropic to OpenAI to Gemini).
- [ ] `/model` can also set a separate (cheaper) model for summarizing and for subagents.
- [ ] Picking a model that cannot use tools shows a warning first.
- [ ] Your model choice is remembered next time you open pk in this project.
- [ ] `pk --model provider/model` uses that model for this run only, without saving it.
- [ ] Each provider works: Anthropic, OpenAI, Gemini, OpenRouter, Groq, xAI, Mistral, DeepSeek, Together.
- [ ] Local models (Ollama, LM Studio) work without a key and cost shows as $0.
- [ ] An unknown model name still works with normal defaults.
- [ ] The CONTEXT panel shows the selected model's real context window (for example `of 1.0M tokens` for a 1M Claude model, `of 400.0k tokens` for `openai/gpt-5.1`), and it changes when you switch models with `/model`.
- [ ] For a model whose context window pk can't learn (for example a local Ollama model), CONTEXT reads `of ? tokens`, the status line shows no `ctx %`, and `/model` says `context unknown`. After you set `contextWindow` for it under `models` in your settings, the real numbers show.
- [ ] Rate limits and network problems show a clear message and pk retries, instead of crashing.

## 19. Subscription sign in (only where allowed)

- [ ] Where a provider allows it, signing in through the browser works without an API key.
- [ ] The sign in token is saved in the keychain and refreshes on its own.
- [ ] Providers that don't allow it (like Claude Pro or Max) are not offered.

## 20. Cost and status line

- [ ] The status line shows provider, model, mode, how full the context is, and cost.
- [ ] It updates live while pk works.
- [ ] In a narrow window it drops less important parts and stays readable.
- [ ] `/cost` shows tokens and cost per provider and model, for this session and the last 30 days.
- [ ] Models with unknown prices show "unknown", never $0.
- [ ] OpenRouter's own cost numbers are used when it gives them.

## 21. Saving and resuming sessions

- [ ] Every chat is saved on its own as you go.
- [ ] `pk --continue` (or `pk -c`) opens the last chat of this project with full history.
- [ ] `pk --resume` shows a list of saved chats (when, where, and what each was about) to pick from.
- [ ] `pk --resume <id>` opens that chat directly.
- [ ] `/resume` inside pk does the same.
- [ ] A resumed chat keeps its to do list and model.
- [ ] A chat that was closed in the middle (Ctrl+C or a crash) can still be resumed.
- [ ] Saved chats contain no API keys.

## 22. Long chats (compaction)

- [ ] `/context` shows how much of the context window is used and by what.
- [ ] `/compact` summarizes older messages and frees space. A notice shows it happened.
- [ ] `/compact <note>` lets you tell it what to focus on in the summary.
- [ ] When a long chat fills the context, pk summarizes on its own and keeps going.
- [ ] After compaction, pk still knows the current task, open to dos and the files it was editing.

## 23. Undo

- [ ] `/undo` lists earlier messages that have file changes after them, newest first, with how many files each would restore.
- [ ] Picking one and confirming puts the files back the way they were before that message.
- [ ] Files pk created after that point are removed.
- [ ] If you changed a file yourself in the meantime, pk warns you and does not overwrite it silently.
- [ ] `/undo` says clearly that changes made by shell commands cannot be undone.

## 24. Images

- [ ] `/image <path>` attaches a PNG, JPEG, GIF or WebP (up to 5 MB) to your next message.
- [ ] Paths with `~`, quotes or spaces work.
- [ ] `/paste` attaches the image on your clipboard.
- [ ] `/image` with nothing after it lists what is attached; `/image clear` removes them.
- [ ] The model can describe the image you sent.
- [ ] With a model that can't see images, pk warns you before sending.

## 25. Custom slash commands

- [ ] A file `.pk/commands/<name>.md` in the project becomes the command `/<name>`.
- [ ] A file in your user commands folder (`~/.pk/commands` on macOS) works in every project.
- [ ] `/help` lists them and marks each as `(user)` or `(project)`.
- [ ] Arguments you type after the command are filled into the prompt.
- [ ] A custom command with the same name as a built in one is skipped with a warning, not used.
- [ ] A broken command file shows a warning when pk opens.

## 26. Hooks

- [ ] A hook in your settings runs before or after a tool, at session start, or at the end of a turn.
- [ ] A "before tool" hook can block a tool, and the model sees the reason.
- [ ] A hook that hangs is stopped after its timeout. A failing hook shows a warning but pk keeps working.
- [ ] Project hooks stay off until you trust them. pk tells you about them when it opens.
- [ ] `/hooks` lists hooks and lets you trust the project ones. Changing project hooks asks for trust again.

## 27. MCP servers (external tools)

- [ ] An MCP server added to your user settings starts, and its tools show up for the model.
- [ ] Both local (command) and remote (URL) servers work.
- [ ] Every MCP tool call goes through the same permission questions.
- [ ] `/mcp` shows each server and whether it is running.
- [ ] A server that crashes or won't start shows an error but pk keeps working.

## 28. Web fetch and search

- [ ] pk can read a web page and gets clean readable text, cut at a size limit.
- [ ] pk can search the web with no setup (default search needs no account).
- [ ] Other search options (SearXNG, Brave) work when set in settings, and give a clear message when something is missing.
- [ ] Text from web pages is treated as information, not as orders (a page saying "ignore your rules" does nothing).
- [ ] Web tools follow permission rules.

## 29. Subagents

- [ ] Ask for a big task (like "build these 3 small apps with subagents"): pk hands parts to helper agents.
- [ ] Several helpers run at the same time.
- [ ] You can see each helper's progress under its task line.
- [ ] When a helper wants to change a file or run a command, you get the same permission question, marked `subagent · <task>`.
- [ ] Helpers can never do more than the main agent is allowed to.
- [ ] Helper costs are added to the session cost.
- [ ] Esc stops the helpers too.
- [ ] Only the helper's short summary is added to the main chat.

## 30. Headless mode (no screen)

- [ ] `pk -p "your task"` runs without the screen and prints the answer.
- [ ] `echo "task" | pk -p` reads the task from the input.
- [ ] `pk -p "task" --output-format json` prints JSON with the answer, turns, tokens, cost, time and changed files.
- [ ] Exit code is 0 for success, and different numbers for failure and for hitting the turn limit.
- [ ] `--max-turns <n>` limits how many model calls it makes.
- [ ] `--timeout <seconds>` stops a run that takes too long.
- [ ] Nothing ever waits for input. Actions that would need a question are denied unless allowed with `--allow "bash(npm test)"` or settings.
- [ ] With no model set, `pk -p` exits with a message telling you to run `pk` to set one up.

## 31. pk-bench (measuring quality)

- [ ] `bun run bench run --pk dist/pk-<os>-<arch> --config <file>` runs the task suite and prints a table with pass rate, cost, turns and time.
- [ ] Results are saved in `bench/results/`.
- [ ] `bun run bench compare <a.json> <b.json>` shows what got better or worse between two runs.
- [ ] The agent cannot see the hidden test files during a run.

## 32. Updates

- [ ] When a newer version exists, pk shows a notice on start that points to `pk update`. Start is not slower.
- [ ] `pk update --check` only tells you if there is a newer version.
- [ ] `pk update` downloads, checks and installs the new version, then confirms it.
- [ ] Setting `update.check` to `false` in settings turns off the notice.
- [ ] No update check happens in headless mode (`pk -p`).

## 33. Final sanity check

- [ ] Do one real task from start to finish in a real project: ask for a small feature, approve the changes, let pk run the tests, and check the result yourself.
- [ ] `--debug` writes logs that help when something goes wrong, and they contain no secrets.
- [ ] Nothing is sent anywhere except the model provider you chose (no tracking).
