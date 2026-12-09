# 0043. Four modes like Claude Code: Manual, Accept edits, Plan with approval, and Auto with a reviewer model

**Date**: 2026-12-09
**Status**: Accepted
**Amends**: [0006](0006-permission-prompts-modes/index.md) (modes, Shift+Tab order, start mode), [0009](0009-permission-rules-always-ask.md) (decision order), [0020](0020-model-switching-roles.md) (a `review` role)

## Summary

pk's permission modes now match Claude Code's ([permission modes](https://code.claude.com/docs/en/permission-modes), [auto mode](https://code.claude.com/docs/en/auto-mode-config), read December 2026):

| Mode (id) | Runs without asking | Asks | Blocks |
|---|---|---|---|
| **Manual** (`normal`) | reads; read-only commands (`ls`, `cat`, `git status`, …) | edits, other commands, network | deny rules |
| **Accept edits** (`accept_edits`) | Manual's, plus edits in the project and `mkdir`, `touch`, `mv`, `cp`, `rm`, `rmdir` on project paths | protected paths, outside paths, destructive commands, other commands | deny rules |
| **Plan** (`plan`) | reads; read-only commands | nothing else: when the plan is ready the model calls `exit_plan_mode`, and you approve it | edits and other commands |
| **Auto** (`auto`) | reads; read-only commands; edits in the project; what the reviewer allows | ask rules, commands outside the sandbox, and everything after the reviewer pauses | deny rules; what the reviewer blocks |
| skip all (`skip_all`) | everything but deny rules | nothing | deny rules |

The internal id `normal` stays (settings, saved sessions and old flags keep working); the screen calls it **Manual**, and `manual` is accepted wherever a mode is typed.

## Decisions (asked of the user, 2026-12-09)

- **Start mode**: the full screen starts in **Auto**. Headless (`pk -p`) still starts in Manual, like `claude -p`: nobody can answer there, and pk-bench numbers must not change silently.
- **Reviewer model**: a new **`review` role** (`/model review provider/model`, `model.review` in settings). Unset, it uses the main model.

## Auto mode

Order for each call (pure `decide`, then the session's reviewer):

1. A deny rule blocks.
2. An ask rule asks, and a command outside the sandbox asks.
3. A read, a read-only command, or an edit inside the project that is not a protected path runs.
4. An allow rule (narrow ones only: `bash`, `bash(*)` and interpreter or package runner wildcards such as `bash(python*)` or `bash(npm run *)` are ignored in auto) or a session allow runs.
5. Anything else goes to the **reviewer**: one real model call with no tools. It sees your recent messages, the project's PK.md text and the call (tool, input, target). It never sees tool results, so a file or web page cannot talk it into allowing something. It answers with one JSON line, `{"verdict":"allow"|"block","reason":"…"}`.
   - `allow` runs the call.
   - `block` refuses it. The model gets `Blocked by auto mode: <reason>` and is told to find a safer way or ask the user; a warning notice shows the reason.
   - No usable verdict (an error, an empty or unparseable reply) blocks, with the error as the reason.
6. After **3 blocks in a row or 20 in a session**, auto mode pauses: step 5 asks you instead (`reason: auto_paused`). Allowing one of those asks resumes auto mode and resets both counts.

The reviewer's policy blocks by default: downloading and running code (`curl … | sh`), sending secrets or project data to outside hosts, deploys and migrations to shared or production systems, deleting or overwriting files that existed before the session outside the project's normal editing, force pushes, `git reset --hard`, `git clean -f`, `git checkout -- .`, `git stash drop`, changing git remotes the user did not name, changing permissions or credentials, and starting other agents with permission checks off. It allows: local work in the project (builds, tests, linters, formatters, installs from the project's manifests or lock files), read-only network requests, and pushes to non-deploy branches of the current repo when the user asked for it. A clear instruction from the user in the conversation ("don't push") wins over these defaults.

A reviewer call's tokens count toward the session cost under the `review` model. In headless mode a block is a refused call like any other, and a pause makes every later reviewed call a refused ask.

## Plan mode approval

`exit_plan_mode {plan}` is a built-in tool of the session. In plan mode it emits a `permission_request` with `reason: "plan_approval"`; the screen shows the plan and three choices:

- `[a]` **Yes, and use auto mode**: switches to Auto; the model is told to start.
- `[y]` **Yes, manually approve edits**: switches to Manual; the model is told to start.
- `[n]` / `[e]` **No, keep planning** (with an optional note): stays in Plan; the model gets the note.

Outside plan mode the tool returns an error (`not in plan mode`). In headless mode the ask is refused with a note telling the model to give the plan as its final answer. While the session is in plan mode, a short `# Plan mode` section is added to the system prompt telling the model to explore read-only and call `exit_plan_mode` when ready.

## Other behavior

- **Protected paths** (`.git/`, `.pk/`, `.vscode/`, `.idea/`, `.husky/`, `.devcontainer/`, `.gitconfig`, `.gitmodules`, shell rc files, `.npmrc`, `.mcp.json`) always ask in Manual and Accept edits (`reason: protected_path`) and go to the reviewer in Auto.
- **Read-only commands**: every part of the command line is one of `ls`, `cat`, `head`, `tail`, `wc`, `pwd`, `echo`, `printf`, `which`, `file`, `stat`, `du`, `df`, `tree`, `grep`/`rg`/`ag`, `find` (without `-exec`, `-execdir`, `-ok`, `-delete`, `-fprint*`), `sort`, `uniq`, `cut`, `diff`, `date`, `whoami`, `uname`, `env`/`printenv` with no command, `true`, `false`, or `git` `status`/`log`/`diff`/`show`/`branch` (listing only)/`rev-parse`/`ls-files`/`blame`/`remote` (listing only)/`config --get`/`--list`; no output redirection to a file (`>` or `>>` other than to `/dev/null`), no command substitution. `sed` and `awk` are never read-only (they can write files and run commands).
- **Shift+Tab**: Manual → Accept edits → Plan → Auto → Manual, with skip all after Auto only when pk started with `--dangerously-skip-permissions`. `/mode` with no argument opens a picker with each mode's one line description; `/mode <name>` sets it.
- The footer shows the mode by name; Auto's marker is `accent`.

## Acceptance criteria

- **AC-1**: `PermissionMode` adds `auto`; `ModelRole` and `Settings.model` add `review`; `AskReason` adds `protected_path`, `auto_paused` and `plan_approval`.
- **AC-2**: `decide` returns `allow`, `ask`, `block` or `review`, in the order above; `isReadOnlyCommand`, `isProjectFileCommand`, `isProtectedPath` and `isBroadAllowRule` are pure and unit tested.
- **AC-3**: The session runs the reviewer for `review` decisions with the `review` role's model, emits its usage, refuses blocks with `AUTO_BLOCKED_TEXT`, and pauses after 3 in a row or 20 in all.
- **AC-4**: `exit_plan_mode` asks with `plan_approval`; `allow_session` sets Auto, `allow_once` sets Manual, `deny` keeps Plan and returns the note.
- **AC-5**: `resolveStartMode` takes the default (`auto` for the screen, `normal` for headless); `--mode` accepts `manual`, `normal`, `accept_edits`, `plan` and `auto`.
- **AC-6**: Shift+Tab, `/mode` and the footer follow the table above; the permission panel shows the plan and its three choices for `plan_approval`.
