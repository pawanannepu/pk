import type { Checkpoint, ContextReport, RewindResult } from "@pk/agent";
import type { Logger } from "@pk/env";
import type {
	AgentEvent,
	CostBreakdown,
	EffortLevel,
	ModelRef,
	ModelRole,
	PermissionAnswer,
	PermissionMode,
	RequestId,
	TodoItem,
} from "@pk/schema";
import type { SlashCommand } from "./commands/registry.ts";
import type { EffortBarSupport } from "./effort-bar.ts";

/**
 * The port the screen drives a session through (spec 0003). `tui` reads core state only from
 * `events`, and speaks back only through these calls. The real `AgentSession` satisfies it, and so
 * does `createScriptedSession` for the demo.
 */
export interface TuiSession {
	/** Every event of the session, in order. Ends when the session ends. */
	readonly events: AsyncIterable<AgentEvent>;
	/** Sends your prompt, unchanged. */
	submit(text: string): void;
	/** Answers one permission request. */
	respond(requestId: RequestId, answer: PermissionAnswer): void;
	/** Stops the running turn. Nothing in #4 calls it; Esc wires it in #15. */
	interrupt(): void;
	/** Changes the permission mode and emits `mode_change` (spec 0006 AC-9). Shift+Tab calls it. */
	setMode(mode: PermissionMode): void;
	/** The mode right now, synchronously, so two fast Shift+Tab presses step two modes. */
	readonly mode: PermissionMode;
	/** Starts a fresh conversation; false while a turn runs (spec 0012 AC-5). Optional for the demo. */
	clear?(): boolean;
	/** Summarizes older messages as a turn; false while a turn runs (spec 0024). */
	compact?(focus?: string): boolean;
	/** Prompts the files can be rewound to, newest first (spec 0032). */
	checkpoints?(): readonly Checkpoint[];
	/** Restores files to before a prompt; false while a turn runs (spec 0032). */
	rewindFiles?(turnId: Checkpoint["turnId"]): Promise<RewindResult | false>;
	/** What fills the context (spec 0012 AC-8). */
	contextReport?(): ContextReport;
	/** This session's calls by model (spec 0021). */
	costReport?(): CostBreakdown;
	/** The visible to do list (spec 0011). */
	readonly todos?: readonly TodoItem[];
	/** Sets a role's model between turns; false while a turn runs (spec 0020 AC-1). Absent in the demo. */
	setModel?(role: ModelRole, ref: ModelRef): boolean;
	/** The model for each role right now (spec 0020). */
	readonly models?: {
		readonly main: ModelRef;
		readonly summarize?: ModelRef;
		readonly subagent?: ModelRef;
		/** The auto mode reviewer (spec 0043). */
		readonly review?: ModelRef;
	};
	/**
	 * Sets the main model's effort for this run, at any time; emits `effort_change` (spec 0045 AC-7).
	 * Absent in the demo, where `/effort` says it is unavailable.
	 */
	setEffort?(
		level: EffortLevel | undefined,
		scope: "saved" | "session" | "default",
	): boolean;
	/** The main model's effort now and the levels it takes (spec 0045 AC-7). */
	readonly effort?: {
		readonly level?: EffortLevel;
		readonly support?: EffortBarSupport;
	};
}

/** A timer handle from `TuiClock`. Opaque to the screen. */
export type TimerHandle = ReturnType<typeof globalThis.setTimeout> | number;

/**
 * Time, passed in so tests drive it by hand. Every interval and timeout the screen starts goes
 * through this, so a test can see that none is pending while idle (AC-19).
 */
export interface TuiClock {
	now(): number;
	setTimeout(fn: () => void, delayMs: number): TimerHandle;
	clearTimeout(handle: TimerHandle): void;
	setInterval(fn: () => void, delayMs: number): TimerHandle;
	clearInterval(handle: TimerHandle): void;
}

/** Fixed facts about this session that the header, footer and rails show. */
export interface TuiInfo {
	readonly version: string;
	/** The project folder, from `findProjectRoot(cwd)` in `cli`. */
	readonly projectRoot: string;
	/** Your home folder, shown as `~`. */
	readonly home: string;
	readonly model: ModelRef;
	readonly mode: PermissionMode;
	/** True only with `--dangerously-skip-permissions`: Shift+Tab may then reach `skip_all`. */
	readonly skipAllAvailable: boolean;
	/** The start model's context window in tokens (spec 0018). The HUD follows later switches. */
	readonly contextWindow?: number;
}

/** The user only `ui` settings, with defaults applied. */
export interface TuiUiSettings {
	readonly background: "pk" | "terminal";
	readonly ascii: boolean;
}

/** The environment variables the screen reads. `cli` passes them in; nothing reads them at module level. */
export interface TuiEnv {
	readonly NO_COLOR?: string;
	readonly COLORTERM?: string;
	readonly TERM?: string;
	readonly LANG?: string;
	readonly LC_ALL?: string;
	readonly LC_CTYPE?: string;
	readonly TMUX?: string;
	/** The terminal app (`Apple_Terminal` for macOS Terminal), for how the hero icon draws. */
	readonly TERM_PROGRAM?: string;
}

/** Why the screen closed. */
export interface TuiExit {
	readonly reason: "quit" | "session_ended";
}

/** One entry of a project folder, for the file explorer. */
export interface WorkspaceEntry {
	readonly name: string;
	readonly kind: "dir" | "file";
}

/**
 * The project folder, read only, for the file explorer. Paths are relative to the project root,
 * with `/` separators; `""` is the root. `cli` builds it on `node:fs`.
 */
export interface TuiWorkspace {
	/** A folder's entries, folders first, then by name. Hidden noise (`.git`) is left out. */
	list(dir: string): Promise<readonly WorkspaceEntry[]>;
	/** A text file's head, or `undefined` when it cannot be read or is binary. */
	read(path: string): Promise<string | undefined>;
}

/** One saved chat of this project, for the chats rail. */
export interface ChatSummary {
	readonly id: string;
	/** The first prompt, cut short. */
	readonly title: string;
	/** ISO time of the last activity. */
	readonly lastAt: string;
	readonly messages: number;
}

/** This project's chats (saved sessions): list them and open an older one in place. */
export interface TuiChats {
	/** Saved chats, newest first, the current one included when it has been saved. */
	list(): Promise<readonly ChatSummary[]>;
	/** The id the current chat is saved under. */
	current(): string | undefined;
	/** Opens a saved chat: its messages replace the current conversation. */
	open(id: string): Promise<void>;
}

/** Everything `startTui` needs. Plain arguments, wired by `cli`. */
export interface TuiOptions {
	readonly session: TuiSession;
	readonly info: TuiInfo;
	readonly ui: TuiUiSettings;
	readonly env: TuiEnv;
	readonly clock: TuiClock;
	readonly logger: Logger;
	/** Prompt history (spec 0014): this project's entries, oldest first, and where new ones go. */
	readonly history?: {
		readonly entries: readonly string[];
		append(text: string): void;
	};
	/** Token highlighting for code blocks: the tree-sitter data folder, inside pk's cache (spec 0013 AC-3). */
	readonly highlight?: { readonly dataPath: string };
	/** Slash commands contributed by `cli`, beside the built ins (spec 0012). */
	readonly commands?: readonly SlashCommand[];
	/** A command line run once when the screen opens, like `/resume` for `pk --resume` (spec 0023 AC-7). */
	readonly startCommand?: string;
	/** Footer hints added by later features, shown before the built in ones. */
	readonly hints?: readonly string[];
	/** Writes text to the clipboard (OSC 52 by default). Returns false when it could not be sent. */
	readonly copy?: (text: string) => boolean;
	/**
	 * Reads tmux's `allow-passthrough` for this pane (`on` covers `all`), asked at each copy inside tmux
	 * so a fix applies at once. With `off`, tmux drops the copy, so pk shows the unsupported notice
	 * instead. Returns `undefined` when it could not be read; unset outside tmux.
	 */
	readonly tmuxPassthrough?: () => "on" | "off" | undefined;
	/** The project folder for the file explorer in the left rail. */
	readonly workspace?: TuiWorkspace;
	/** This project's chats for the chats rail. */
	readonly chats?: TuiChats;
	/** A model's prices per million tokens, from the live model directory, for the cost rail. */
	readonly priceOf?: (
		ref: ModelRef,
	) => { readonly input: number; readonly output: number } | undefined;
	/** Ctrl+C. The terminal is in raw mode, so it arrives as a key; `cli` maps it to its own SIGINT path. */
	readonly onQuit?: () => void;
	/** Ctrl+Z, mapped by `cli` to SIGTSTP. */
	readonly onSuspend?: () => void;
}

/** The real clock, for `cli`. Built on demand, never at module load. */
export function systemClock(): TuiClock {
	return {
		now: () => Date.now(),
		setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
		clearTimeout: (handle) => globalThis.clearTimeout(handle),
		setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
		clearInterval: (handle) => globalThis.clearInterval(handle),
	};
}
