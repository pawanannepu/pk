# 0022. Status line: the footer values gain context usage and fit any width by a fixed drop order

**Date**: 2026-12-08
**Status**: Proposed

## Summary

The footer already shows the permission mode, the model, session tokens and session cost, and it updates live from the HUD state. This feature makes it the status line the scope asks for. It adds context usage (`ctx 42%`, from the last call's input tokens over the model's context window, spec 0020), and it replaces the rule "values never drop" with a pure layout. When the line is too narrow, values shorten or drop in a fixed order, so the line never wraps or clips. Every value passes `redact()` and `sanitizeForScreen` before it is shown.

## Requirements

**User stories**:
- As a pk user, I want to see the provider, model, mode, context use and cost at a glance.
- As a pk user, I want the line to stay readable in a narrow window.

**Acceptance criteria**:
- **AC-1**: `statusValues(input, width)` in `tui/src/status.ts` is pure. Its input holds the mode, the model, total tokens, the cost text, the last context tokens and the context window. Its full form, in order, is `mode`, `provider/model`, `ctx <n>%` (only when the window is known and a call has been made; since v1.0.2 "known" means the model's real window, never the 128,000 stand in, see [spec 0018](0018-model-catalog-presets.md) AC-3), `<tokens> tok` and the cost.
- **AC-2**: When the values do not fit `width` (each value takes its width plus 5 cells, plus 1), the layout steps through these forms until they fit, and keeps the first that does: (1) drop the tokens; (2) the model without its provider; (3) drop the context; (4) the model cut to 16 cells with `…` (or `...` in ASCII); (5) mode and cost only; (6) the mode only. Hints drop before any value does, as today.
- **AC-3**: The context value has the warning tone at 80% (`CONTEXT_WARN_RATIO`) or more, matching the rail gauge.
- **AC-4**: Every shown value goes through `redact()` and `sanitizeForScreen`. A provider or model name never shows a secret, even one set by mistake in settings.
- **AC-5**: The line updates on every HUD state change (`usage`, `model_change`, `mode_change`); tests cover 120, 80 and 60 columns (the screen's minimum width).
- **AC-6**: `bun run check` passes.

## Options considered

- **A user command for the status line** (run a shell command and show its output): (1) not now (chosen: it runs a subprocess on every update, which needs the sandbox and hooks work of #32 and #35 first); (2) now (would bypass permissions).
- **Shrinking**: (1) a fixed order of forms (chosen: predictable and easy to test); (2) proportional truncation of every value (jittery as numbers change).

## Decision

**Chosen**: a pure `statusValues` layout used by the footer, with a context value and a fixed drop order.

## Feature design

- `tui/src/status.ts`: `StatusInput`, `StatusValue` (`text`, `tone`), `statusValues`.
- `tui/src/ui/footer.tsx`: builds `StatusInput` from the HUD state and renders the chosen form.

**Critical test scenarios**: every form step at shrinking widths (AC-2); context present only with a window and a call, warn tone (AC-1, AC-3); a secret in a model name is redacted (AC-4); footer snapshots (AC-5).

## Build plan

1. `status.ts` with unit tests.
2. Footer wiring and snapshots; `bun run check`.

## Consequences

**Positive**: one line answers "which model, which mode, how full, how much".
**Negative**: at very narrow widths only the mode remains.

## Follow-up

- A user status line command once hooks (#35) define how pk runs user commands safely.

## Rationale

The footer already had the data and live updates; what was missing was context use and a rule for narrow windows. A pure layout function keeps the rule testable without a renderer.
