# Epic: Headless

Running pk without a person at the keyboard, and measuring how well it works. Part of the [pk scope](index.md).

## Slice 8: Headless and measurement

### 26. Headless mode · in-progress
`pk -p "task"` runs without interaction and returns text or JSON with the final answer, turn count, token usage, cost, duration and the files changed.
**Done when:** the JSON output is a documented, versioned contract; exit codes tell success, failure and turn limit apart; permissions follow flags and rules since nobody can be asked; a run never hangs waiting for input.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0025-headless-mode.md)
- [x] Design it (spec): `/architect headless mode`
- [x] Build it: `/develop headless mode`
  - [x] Result contract and JSON Schema
  - [x] Headless runner and formatters
  - [x] pk -p flags, wiring and exit codes
- [ ] Verify it: `/check verify headless mode`
- [ ] Test it: `/test headless mode`
- [ ] Review it (fresh model): `/check review headless mode`
- [ ] Document it: `/document headless mode`

### 27. pk-bench harness · in-progress
An evaluation harness that runs pk headlessly on small coding tasks in fresh copies, checks the results with hidden tests, and reports pass rate, cost, turns and variance across repeated runs, so providers, models and prompts can be compared.
**Done when:** one command runs a task set against chosen providers, models or prompt versions; hidden tests stay out of the agent's reach; reports show pass rate, cost, turns and variance per configuration and can be compared over time. (basis: grading agent output by running tests, as in SWE-bench; keeping the tests hidden is pk's own choice)
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0026-pk-bench-harness.md)
- [x] Design it (spec): `/architect pk-bench harness`
- [x] Build it: `/develop pk-bench harness`
  - [x] Task and config loading, report summary
  - [x] Runner, compare and the bench command
- [ ] Verify it: `/check verify pk-bench harness`
- [ ] Test it: `/test pk-bench harness`
- [ ] Review it (fresh model): `/check review pk-bench harness`
- [ ] Document it: `/document pk-bench harness`

### 28. pk-bench task suite · in-progress
The starter set of small coding tasks: bug fixes, small features, refactors and test writing, across a few languages, each with hidden tests.
**Done when:** the suite has enough tasks to separate a strong model from a weak one with low variance, runs offline after setup, and is easy to extend with one folder per task.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0027-pk-bench-task-suite.md)
- [x] Design it (spec): `/architect pk-bench task suite`
- [x] Build it: `/develop pk-bench task suite`
  - [x] Ten task folders with solutions
  - [x] Self test and Biome ignore
- [ ] Verify it: `/check verify pk-bench task suite`
- [ ] Test it: `/test pk-bench task suite`
- [ ] Review it (fresh model): `/check review pk-bench task suite`
- [ ] Document it: `/document pk-bench task suite`
