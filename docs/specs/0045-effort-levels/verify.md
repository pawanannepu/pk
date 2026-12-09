# Verify: Effort levels · spec 0045 · updated 2026-12-09
_Steps derived from spec 0045 acceptance criteria and its Value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

The manual steps need a real key for the provider named. The live list steps also need network access, so the list can refresh.

## Commands
- [x] `bun run check` → lint, typecheck, boundaries, schemas and tests all pass → AC-16
- [x] `pk -p --effort huge "hi"` and `pk --effort huge -p "hi"` → exit 2, stderr `pk: --effort must be one of low, medium, high, xhigh, max.` → AC-13
- [ ] `bun run test:e2e --binary dist/pk-darwin-arm64` → all checks pass. On 2026-12-09 one check failed (16 colors: background slot 9 from the hero icon colors), which comes from uncommitted hero and logo work, not this feature → AC-16
- [ ] `pk -p --effort high "say hi"` with main model `anthropic/claude-opus-5-5` → the request carries `output_config.effort: "high"` and `thinking: {type: "adaptive"}` (check with a logging proxy or the provider console), and `.pk/settings.local.json` is unchanged → AC-6, AC-13, AC-15
- [ ] `pk -p "say hi"` with no saved effort and no flag, on Anthropic, OpenRouter and Gemini → requests carry no `output_config`, `thinking`, `reasoning`, `reasoning_effort` or `thinkingLevel`/`thinkingBudget` beyond `includeThoughts` → AC-1, AC-15

## UI / manual
- [ ] On `anthropic/claude-opus-5-5`, `/effort` → the bar replaces the input: title, `Faster` and `Smarter` at the ends, a rule with a marker on `medium`, all five levels, caption `The default effort for this model`, hint `←/→ to adjust · s to use this session only · Enter to save · Esc to cancel` → AC-9
- [ ] In that bar press → then Enter → `.pk/settings.local.json` holds `"effort": {"anthropic/claude-opus-5-5": "high"}` with every other key kept; notice `Effort for anthropic/claude-opus-5-5 is now high (saved for this project).`; the status line shows `high` after the model; the next request carries `output_config.effort: "high"` → AC-6, AC-10, AC-14, AC-15
- [ ] Restart `pk` in the same project → the status line shows `high` from the start, and the first request carries it → AC-6
- [ ] `/effort`, press `s` → notice says `(this session only)`; the settings file is unchanged → AC-10
- [ ] `/effort`, press Esc → nothing changes, no notice → AC-10
- [ ] On `anthropic/claude-sonnet-4-6`, `/effort` → `xhigh` is dimmed; from `high`, → lands on `max` → AC-9, AC-10
- [ ] Save `xhigh` on Opus, then `/model anthropic/claude-sonnet-4-6` with the same saved key copied to Sonnet in the file → one notice `anthropic/claude-sonnet-4-6 doesn't support xhigh; using high.`; requests carry `high`; the file still says `xhigh` → AC-5, AC-7, AC-8
- [ ] On `ollama/qwen3`, `/effort` → every level dimmed, no marker, caption `ollama/qwen3 doesn't support effort levels. Declare them under models."ollama/qwen3".effort in settings if it does.`, hint `Esc to close`; `s` and arrows do nothing; Esc or Enter closes → AC-11
- [ ] `pk --effort high` on `ollama/qwen3` → one notice `ollama/qwen3 doesn't support effort levels; using its default.`; requests carry no effort → AC-8, AC-13
- [ ] `/effort high session` → applies, nothing written; `/effort default` → the saved key is removed (the `effort` object goes when empty) and requests carry no effort; `/effort bogus` and `/effort high now` → warning with the usage → AC-12
- [ ] Start a long turn, run `/effort max` while it streams → the call in flight is unchanged; the next model request in that turn carries `max` → AC-7
- [ ] Narrow the terminal slowly with an effort set → the effort value disappears from the status line before the token count does → AC-14
- [ ] Use the task tool (a subagent) and `/compact` with an effort set → subagent and summary requests carry no effort → AC-6

## Value sourcing
- [ ] Bright and dimmed levels come from the main model's support: add `"models": {"ollama/qwen3": {"effort": {"levels": ["low", "high"]}}}` to settings → `/effort` on `ollama/qwen3` shows only `low` and `high` bright; set `"levels": []` on Opus → Opus shows the unsupported bar → AC-2
- [ ] Live source: on an OpenRouter model whose list entry has `reasoning` in `supported_parameters` (for example a reasoning model not in the catalog) → `/effort` offers `low, medium, high`; a Gemini model the list marks `thinking` → `low, high` → AC-3
- [ ] Marker start: with a saved level → marker on it; none saved → on the model's default; a live model with no default → middle supported level and caption `Vendor default` → AC-9
- [ ] Saved key and file: at the home folder as project root, Enter writes to the user settings file, not `.pk/settings.local.json`; an unparsable `.pk/settings.local.json` is left alone with a warning → AC-10
- [ ] Budget: on `anthropic/claude-haiku-4-5` at `low` with `maxOutput` 64,000 → `thinking.budget_tokens: 12800`, no `output_config`; set `models."anthropic/claude-haiku-4-5".maxOutput` to 1500 → no thinking sent → AC-15
- [ ] Host switch: the same `high` on `openrouter/...` sends `reasoning: {effort: "high"}`; on `openai/...` or `groq/...` (with an override declaring support) sends `reasoning_effort: "high"` → AC-15
- [ ] Gemini shape: `gemini/gemini-2.5-pro` sends `thinkingBudget`, `gemini/gemini-3-pro` sends `thinkingLevel` → AC-15

## Acceptance criteria coverage
- AC-1 … no choice step, `@pk/schema` exports (unit tests) · AC-2 … value sourcing support steps · AC-3 … live source step · AC-4 … `bun run check` (schema file current), merge test · AC-5 … clamp step, `resolveEffort` tests · AC-6 … save and restart, subagent and compact steps · AC-7 … mid turn and model switch steps · AC-8 … clamp and unsupported notices · AC-9 … bar layout and marker start · AC-10 … Enter, `s`, Esc, file rules · AC-11 … unsupported bar · AC-12 … command arguments · AC-13 … flag commands · AC-14 … status line and narrow width · AC-15 … request shape steps · AC-16 … `bun run check`, `test:e2e`
