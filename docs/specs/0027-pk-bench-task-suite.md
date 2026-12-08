# 0027. pk-bench task suite: ten small tasks across TypeScript, Python and shell, each with a hidden check and a reference solution

**Date**: 2026-12-08
**Status**: Proposed

## Summary

The starter suite lives in `packages/bench/tasks/<id>/`, one folder per task, in the format of spec 0026 (`task.json`, `repo/`, `hidden/`). Each task also has a `solution/` folder: the files that, copied over `repo/`, make the hidden check pass. The harness never copies `solution/`, so the agent never sees it. A self test in `bun run check` proves every task is sound: the check must fail on the untouched starting files and pass once the solution is applied. The suite has ten tasks across four kinds (bug fix, feature, refactor, test writing) and three languages (TypeScript on Bun, Python 3 with the standard library, and bash). Every check uses only what those runtimes ship, so after setup the suite runs with no network and no package installs.

## Requirements

**User stories**:
- As a pk maintainer, I want a starter suite whose tasks are trustworthy: none passes by doing nothing, and each can be solved.
- As a pk maintainer, I want to add a task by adding one folder.

**Acceptance criteria**:
- **AC-1**: Ten tasks under `packages/bench/tasks/`. They cover every kind (`bugfix`, `feature`, `refactor`, `tests`) and three languages (`typescript`, `python`, `bash`), and every one loads through `loadTasks` with no problems.
- **AC-2**: Checks need only `bun`, `python3` and `bash`, with no packages and no network. TypeScript checks are `bun run check.ts` using `node:assert`; Python checks are `python3 check.py`; shell checks are `bash check.sh`.
- **AC-3**: Every task has `solution/`. The self test (`packages/bench/src/tasks.test.ts`) copies `repo/` and `hidden/` to a temp folder and the check must exit non zero. It then copies `solution/` over and the check must exit 0. A task whose language runtime is missing is skipped with a note, not failed.
- **AC-4**: No file under `tasks/` matches the root `bun test` patterns (`*.test.*`, `*_test.*`, `*.spec.*`), and Biome ignores `packages/bench/tasks`, so task code is never linted or tested as pk code.
- **AC-5**: A test writing task grades the tests the agent writes. They must pass against the correct code and fail against each of several broken versions kept in `hidden/`.

## Options considered

- **Size**: (1) ten small tasks (chosen: enough to separate strong and weak models across kinds and languages, and one full run stays cheap); (2) dozens of tasks (more signal, but costly to run three repeats per configuration).
- **Proving tasks sound**: (1) a reference solution and a self test in the gate (chosen: catches checks that pass on the starting files or can never pass); (2) manual review only.
- **Check runtimes**: (1) only built in runtimes and standard libraries (chosen: works offline, needs nothing installed per run); (2) per task package installs (slow, and needs the network).

## Decision

**Chosen**: ten tasks with hidden checks and solutions, a self test in `bun run check`, standard library checks only.

## Feature design

| id | kind | language | what the agent must do |
| --- | --- | --- | --- |
| `ts-range-sum` | bugfix | typescript | fix an off by one in an inclusive range sum |
| `ts-async-order` | bugfix | typescript | `loadAll` returns before its `forEach(async)` work ends; return results in input order |
| `ts-parse-duration` | feature | typescript | implement `parseDuration("1h30m")` to seconds, throwing on bad input |
| `ts-lru-cache` | feature | typescript | implement an LRU cache class with `get`, `set` and a capacity |
| `ts-extract-validator` | refactor | typescript | move a duplicated email check into an exported `isValidEmail` in `validate.ts` and use it in both callers |
| `py-word-count` | bugfix | python | word counts must ignore case and surrounding punctuation |
| `py-roman` | feature | python | implement `to_roman` and `from_roman` for 1 to 3999 |
| `py-stack-tests` | tests | python | write `test_stack.py` unittest tests that catch the broken stacks |
| `sh-backup-spaces` | bugfix | bash | `backup.sh` breaks on file names with spaces |
| `sh-csv-total` | feature | bash | write `total.sh` that sums a CSV column by header name |

- `packages/bench/tasks/<id>/{task.json,repo/,hidden/,solution/}`.
- `packages/bench/src/tasks.test.ts`: the self test (AC-3, AC-4).
- `biome.json`: ignore `packages/bench/tasks`.

**Critical test scenarios**: every task loads; every check fails on the starting files and passes with the solution; no task file matches the test patterns.

## Build plan

1. The ten task folders with solutions.
2. The self test and the Biome ignore; `bun run check`.

## Consequences

**Positive**: the bench has a real, sound suite on day one, and adding a task is one folder plus a solution.
**Negative**: ten tasks give a coarse pass rate; small differences between configurations need more repeats or more tasks.

## Follow-up

- More tasks, and multi file tasks in larger repos.
- More languages (Go, Rust) once their toolchains can be assumed.

## Rationale

A self tested suite of small standard library tasks is the cheapest way to make bench numbers trustworthy, and the solutions double as documentation of what each task wants.
