/**
 * @pk/tui: the full screen terminal UI (OpenTUI with Solid). The only package that may import
 * `@opentui/*` or `solid-js`.
 *
 * `startTui` runs the screen (spec 0003) on any `TuiSession`; today `cli` passes the scripted demo
 * session, and #6 passes the real one. `cli` loads this package with a dynamic `import()` so
 * `pk --version` and `pk -p` never load OpenTUI's native library.
 */

/** The built in slash commands; `registry` returns the final registry `/help` lists. */
export { builtinCommands } from "./commands/builtins.ts";
/** The slash command framework (spec 0012): what a command is, what it can do, and the built ins. */
export {
	buildRegistry,
	type CommandContext,
	type PickOption,
	type Registry,
	type SlashCommand,
} from "./commands/registry.ts";
/** The scripted demo: `pk __tui-demo` plays it through `createScriptedSession`. */
export {
	DEMO_SCRIPT,
	type DemoEvent,
	type DemoStep,
	type DemoTurn,
} from "./demo/script.ts";
/** A `TuiSession` that plays a committed script instead of calling a model. */
export {
	createScriptedSession,
	type ScriptedSessionOptions,
} from "./demo/scripted-session.ts";
/** The `/effort` bar's input and result (spec 0045), for the command `cli` contributes. */
export type {
	EffortBarInput,
	EffortBarResult,
	EffortBarSupport,
} from "./effort-bar.ts";
/** Token and dollar formatting shared with `cli` commands (spec 0021): `12.4k`, `$0.0123`. */
export { formatMicroUsd, formatTokens } from "./format.ts";
/** The screen's lifecycle handle, shared by `startTui` and the smoke screen. */
export type { TuiHandle } from "./screen.ts";
/** The session port and the options `startTui` takes. */
export {
	type ChatSummary,
	systemClock,
	type TimerHandle,
	type TuiChats,
	type TuiClock,
	type TuiEnv,
	type TuiExit,
	type TuiInfo,
	type TuiOptions,
	type TuiSession,
	type TuiUiSettings,
	type TuiWorkspace,
	type WorkspaceEntry,
} from "./session.ts";
/** Starts the full screen UI. */
export { startTui } from "./shell.tsx";
/** The OpenTUI smoke screen that proves the stack inside the compiled binary (spec 0001). */
export {
	type SmokeOptions,
	type SmokeResult,
	SmokeScreen,
	startSmokeScreen,
} from "./smoke.tsx";
