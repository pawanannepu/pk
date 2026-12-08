# 0026. pk-bench harness: run the compiled pk headlessly on task copies, grade with hidden checks, report per configuration

**Date**: 2026-12-08
**Status**: Proposed

## Summary

`@pk/bench` is its own command, `bun run bench`, that drives the real `pk` binary from outside (spec 0001). For each configuration (a model, optional provider settings, an optional system prompt version), each task and each repeat, it copies the task's starting files to a fresh temporary folder and gives `pk -p` a fresh `PK_HOME` holding only that configuration's settings. It runs `pk -p "<prompt>" --output-format json` with the task's allow rules, and parses the `HeadlessResult` (spec 0025). Only after pk exits does it copy the task's hidden check files into the folder and run the check command; the run passes when the check exits 0. The hidden files live outside the working folder until then, so the agent cannot read or change them. Results go to a JSON report in `bench/results/`, and a table on stdout shows, per configuration, pass rate, the spread of pass rate across repeats, mean cost, mean turns and mean duration. `bun run bench compare <a.json> <b.json>` prints the differences between two reports, so changes can be compared over time.

## Requirements

**User stories**:
- As a pk maintainer, I want one command that runs a task set against chosen models, providers or prompt versions.
- As a pk maintainer, I want results I can trust: fresh copies, hidden checks, repeated runs with their variance.
- As a pk maintainer, I want to compare reports over time.

**Acceptance criteria**:
- **AC-1**: A task is a folder with `task.json` (`id`, `title`, `kind` of `bugfix`, `feature`, `refactor` or `tests`, `language`, `prompt`, `check` as an argv array, `allow?` permission rules, `maxTurns?`, `timeoutSeconds?`), `repo/` (the starting files) and `hidden/` (the check files). `loadTasks(dir)` parses every task folder with Zod and reports bad ones by folder name.
- **AC-2**: A configuration file (`bench/configs/<name>.json`) has `name`, `model` (`provider/model`), optional `providers` (written into the run's settings), optional `promptVersion` (passed as `PK_PROMPT_VERSION`) and optional `env` names to pass through (API key variables). Nothing else from the environment reaches pk except `PATH`, `HOME`, `TERM`, `LANG` and the named variables.
- **AC-3**: One run: copy `repo/` to a new temp folder; write `<home>/settings.json` with the model and providers; run `pk -p` there with `--output-format json`, `--max-turns`, `--allow` per rule and `--timeout`; parse stdout as `HeadlessResult` (a run whose output does not parse is recorded as `status: "harness_error"`); then copy `hidden/` into the folder and run `check` with a 120 second limit. `passed` is the check's exit code being 0. The temp folders are removed afterwards unless `--keep` is given.
- **AC-4**: `bun run bench run --pk <binary> --config <file>... [--tasks <dir>] [--task <id>...] [--runs <n>] [--jobs <n>] [--out <dir>] [--keep]` runs every configuration × task × repeat (default 3 repeats, 1 job), writes `bench/results/<UTC time>.json`, and prints the summary table.
- **AC-5**: The report holds every run record (`config`, `task`, `repeat`, `status`, `passed`, `turns`, `cost`, `usage`, `durationMs`, `checkOutput` cut to 2,000 characters) and a summary per configuration: `passRate` (passed runs over runs), `passRateStdDev` (the standard deviation of each repeat's pass rate), `meanCostMicroUsd` over priced runs with `unpricedRuns` counted, `meanTurns` and `meanDurationMs`. `summarize(records)` is pure.
- **AC-6**: `bun run bench compare <a> <b>` prints per configuration name the two pass rates, mean costs and mean turns and their differences; configurations only in one report are listed as added or removed.
- **AC-7**: Tests run offline with an injected `runPk` and check runner; `bun run check` passes.

## Options considered

- **How pk is driven**: (1) the compiled binary as a subprocess (chosen: it measures what users run, and spec 0001 places bench outside the process); (2) importing the agent in process (skips the CLI and headless paths).
- **Hiding the tests**: (1) copy the hidden files in only after pk exits (chosen: simple, and nothing to read during the run); (2) a separate folder with permission rules (pk could still be allowed to read it).
- **Variance**: (1) the standard deviation of per repeat pass rates (chosen: shows how much one full run of the suite can move); (2) per task variance only (too noisy to compare configurations).

## Decision

**Chosen**: a `@pk/bench` package with `run` and `compare`, task folders with hidden checks, fresh copies and homes per run, a JSON report with a pure summary.

## Feature design

- `packages/bench/src/task.ts`: `TaskSpec`, `loadTasks`.
- `src/config.ts`: `BenchConfig`, `loadConfig`, `runEnv`.
- `src/run.ts`: `RunPk`, `RunCheck` ports, `runOne`, `runAll` (with a job limit).
- `src/report.ts`: `RunRecord`, `summarize`, `summaryTable`, `compareReports`.
- `src/main.ts`: argument parsing and the real ports (`Bun.spawn`, temp folders, copies).
- `scripts/check-boundaries.ts`: `bench` may also use `zod`.

**Critical test scenarios**: task and config parsing with bad folders (AC-1, AC-2); one run with a fake `runPk` that edits files, hidden files absent during the run and present for the check (AC-3); unparsable output (AC-3); summary math including standard deviation and unpriced runs (AC-5); compare with added and removed configurations (AC-6).

## Build plan

1. Package, task and config loading, the pure report; tests.
2. The runner with ports and the real `main`; `bun run check`.

## Consequences

**Positive**: prompt, model and provider changes can be judged by numbers.
**Negative**: real runs cost money and need keys; the harness itself never runs in `bun run check` against a real model.

## Follow-up

- Running each task in a container for stronger isolation.
- A trend view over many reports.

## Rationale

Running the shipped binary on copies with hidden checks is the smallest setup that gives trustworthy pass rates, and the headless JSON contract already carries cost, turns and duration.
