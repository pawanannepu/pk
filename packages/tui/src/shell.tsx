import type {
	InputRenderable,
	KeyEvent,
	ScrollBoxRenderable,
	TextareaRenderable,
} from "@opentui/core";
import {
	useKeyboard,
	usePaste,
	useRenderer,
	useSelectionHandler,
	useTerminalDimensions,
} from "@opentui/solid";
import type { PermissionAnswer, RequestId } from "@pk/schema";
import {
	type Accessor,
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
	onMount,
	Show,
} from "solid-js";
import { builtinCommands } from "./commands/builtins.ts";
import {
	buildRegistry,
	type CommandContext,
	type PickOption,
	parseCommandLine,
	type Registry,
	suggest,
} from "./commands/registry.ts";
import { decideCopy } from "./copy.ts";
import {
	type EffortBarResult,
	type EffortBarState,
	effortKey,
	openEffortBar,
} from "./effort-bar.ts";
import { ASCII_GLYPHS, glyphSet } from "./glyphs.ts";
import { createHighlighter } from "./highlight.ts";
import {
	continuedLine,
	HISTORY_START,
	type HistoryCursor,
	historyDown,
	historyUp,
} from "./history.ts";
import { initialHudState, type PendingPermission } from "./hud/state.ts";
import { createHudStore, type HudStore, pumpEvents } from "./hud/store.ts";
import {
	BOTTOM_PANEL_MAX_RATIO,
	COPY_FLASH_MS,
	COPY_MAX_CHARS,
	PERMISSION_GUARD_MS,
	SPINNER_INTERVAL_MS,
} from "./hud-constants.ts";
import { cursorOn, ICON_BLINK_MS, iconDrawing } from "./icon.ts";
import { layoutFor, MIN_HEIGHT, MIN_WIDTH, RAIL_GAP } from "./layout.ts";
import {
	expandPasteTokens,
	PASTE_COLLAPSE_CHARS,
	PASTE_COLLAPSE_LINES,
	pasteToken,
} from "./paste.ts";
import {
	cleanNote,
	NOTE_MAX_CHARS,
	nextMode,
	normalizeNoteDraft,
} from "./permission-keys.ts";
import { openScreen, type TuiHandle } from "./screen.ts";
import type { TimerHandle, TuiExit, TuiOptions } from "./session.ts";
import {
	nativeColorTerm,
	resolveColorMode,
	resolveTheme,
	terminalColorCapabilities,
} from "./theme.ts";
import { BusyLine } from "./ui/busy.tsx";
import { createChats } from "./ui/chats.tsx";
import {
	filterPick,
	PickPanel,
	type PickState,
	SecretPanel,
	Suggestions,
} from "./ui/command-ui.tsx";
import { type Hud, HudProvider } from "./ui/context.tsx";
import { EffortBar } from "./ui/effort-bar.tsx";
import {
	createExplorer,
	type FilePreview,
	PreviewPane,
} from "./ui/explorer.tsx";
import { Footer } from "./ui/footer.tsx";
import { Header } from "./ui/header.tsx";
import { HERO_MIN_COLS, Hero, heroMinRows, TooSmall } from "./ui/hero.tsx";
import { InputPanel } from "./ui/input.tsx";
import { PERMISSION_FIXED_ROWS, PermissionPanel } from "./ui/permission.tsx";
import { Words } from "./ui/primitives.tsx";
import { LeftRail, RightRail } from "./ui/rails.tsx";
import { TranscriptItems } from "./ui/transcript.tsx";

/** Header (2 rows) plus footer (1 row). */
const CHROME_ROWS = 3;

/** `[e]` opens the note field instead of answering (spec 0006 AC-6). */
const NOTE_KEY = "e";

const ANSWERS: Readonly<Record<string, PermissionAnswer>> = {
	y: { decision: "allow_once" },
	a: { decision: "allow_session" },
	n: { decision: "deny" },
};

/**
 * The whole screen (spec 0003). Mounted once for the session: layout changes, `too_small` and
 * permission prompts never unmount the transcript, the input or the panel.
 */
export function TuiApp(props: { options: TuiOptions; store?: HudStore }) {
	const options = props.options;
	const { clock } = options;
	const renderer = useRenderer();
	const dims = useTerminalDimensions();
	const store =
		props.store ??
		createHudStore(
			initialHudState(
				options.info.model,
				options.info.mode,
				options.info.contextWindow,
			),
			clock,
		);
	const state = store.state;

	// Theme: NO_COLOR, then capabilities once reported (repaint on change), else the env guess.
	const nativeTermSet = nativeColorTerm(options.env) !== undefined;
	const [caps, setCaps] = createSignal(
		terminalColorCapabilities(renderer.capabilities, nativeTermSet),
	);
	const onCaps = () =>
		setCaps(terminalColorCapabilities(renderer.capabilities, nativeTermSet));
	renderer.on("capabilities", onCaps);
	onCleanup(() => renderer.off("capabilities", onCaps));
	const mode = createMemo(() =>
		resolveColorMode({ env: options.env, capabilities: caps() }),
	);
	const theme = createMemo(() => resolveTheme(mode(), options.ui.background));
	const glyphs = glyphSet(options.env, options.ui.ascii);

	// Motion is signal only (AC-19): one shared interval while a turn runs or a request is open.
	const [now, setNow] = createSignal(clock.now());
	const [frame, setFrame] = createSignal(0);
	const animating = createMemo(
		() => state().turn.status === "running" || state().permissions.length > 0,
	);
	createEffect(
		on(animating, (moving) => {
			if (!moving) return;
			setNow(clock.now());
			const handle: TimerHandle = clock.setInterval(() => {
				setNow(clock.now());
				setFrame((f) => f + 1);
			}, SPINNER_INTERVAL_MS);
			onCleanup(() => clock.clearInterval(handle));
		}),
	);

	// The event pump runs for the life of the screen.
	let stopped = false;
	onMount(() => {
		void pumpEvents(options.session.events, store.enqueue, () => stopped);
	});
	onCleanup(() => {
		stopped = true;
		store.dispose();
	});

	const [railsHidden, setRailsHidden] = createSignal(false);
	const layout = createMemo(() =>
		layoutFor({
			width: dims().width,
			height: dims().height,
			railsHidden: railsHidden(),
		}),
	);
	const centerHeight = () => Math.max(1, dims().height - CHROME_ROWS);

	// The rails you can work in (Ctrl+E files, Ctrl+S chats); the input has the keys otherwise.
	const explorer = createExplorer(options.workspace, options.logger);
	const chats = createChats(options.chats, options.logger);
	const [railFocus, setRailFocus] = createSignal<"files" | "chats" | undefined>(
		undefined,
	);
	onMount(() => {
		explorer.start();
		chats.refresh();
	});
	// After each turn (and after /clear or a resume) the chat list and open folders are read again.
	createEffect(
		on(
			() => [state().turn.status, state().hasMessage] as const,
			([status]) => {
				if (status !== "idle") return;
				chats.refresh();
				explorer.refresh();
			},
			{ defer: true },
		),
	);
	createEffect(
		on(
			() => layout().left || layout().right,
			(room) => {
				if (!room && railFocus() === "files") setRailFocus(undefined);
			},
		),
	);
	createEffect(
		on(
			() => layout().right,
			(right) => {
				if (!right && railFocus() === "chats") setRailFocus(undefined);
			},
		),
	);
	const bottomMax = () =>
		Math.max(3, Math.floor(centerHeight() * BOTTOM_PANEL_MAX_RATIO));

	// The hero (AC-16): pk's icon until the first message, its cursor blinking every ICON_BLINK_MS on
	// one timer aligned to the blink, for as long as it shows. Start notices and the skip all line
	// show under it (spec 0006 AC-11).
	const heroVisible = () => !state().hasMessage;
	const transcriptRows = () => centerHeight() - 3;
	const heroDrawing = iconDrawing(options.env.TERM_PROGRAM);
	const artMode = () =>
		glyphs !== ASCII_GLYPHS &&
		transcriptRows() >= heroMinRows(heroDrawing) &&
		layout().centerWidth >= HERO_MIN_COLS;
	const heroShowing = createMemo(() => heroVisible() && artMode());
	const [heroNow, setHeroNow] = createSignal(clock.now());
	createEffect(
		on(heroShowing, (showing) => {
			if (!showing) return;
			setHeroNow(clock.now());
			let tick: ReturnType<typeof clock.setInterval> | undefined;
			const align = clock.setTimeout(
				() => {
					setHeroNow(clock.now());
					tick = clock.setInterval(
						() => setHeroNow(clock.now()),
						ICON_BLINK_MS,
					);
				},
				ICON_BLINK_MS - (clock.now() % ICON_BLINK_MS) + 5,
			);
			onCleanup(() => {
				clock.clearTimeout(align);
				if (tick !== undefined) clock.clearInterval(tick);
			});
		}),
	);

	// Permission requests: the head of the queue shows; each newly shown request restarts the guard.
	const head = createMemo(() => state().permissions[0]);
	const [guardUntil, setGuardUntil] = createSignal(0);
	createEffect(
		on(
			() => head()?.requestId,
			(id) => {
				if (id === undefined) return;
				setGuardUntil(clock.now() + PERMISSION_GUARD_MS);
				const handle = clock.setTimeout(
					() => setNow(clock.now()),
					PERMISSION_GUARD_MS,
				);
				onCleanup(() => clock.clearTimeout(handle));
			},
		),
	);
	const listening = () => head() !== undefined && now() >= guardUntil();

	// The note field (spec 0006 AC-6): a local signal, not HUD state, so typing dispatches nothing.
	// Each newly shown request starts on the keys row; the guard is not restarted by opening it.
	const [noteOpen, setNoteOpen] = createSignal(false);
	let noteInput: InputRenderable | undefined;
	let draft = "";
	createEffect(
		on(
			() => head()?.requestId,
			() => {
				setNoteOpen(false);
				draft = "";
			},
		),
	);
	const onNoteInput = (value: string) => {
		const clean = normalizeNoteDraft(value);
		draft = clean;
		if (clean !== value && noteInput) noteInput.value = clean;
	};
	const onNotePaste = (text: string) => {
		const room = NOTE_MAX_CHARS - [...draft].length;
		if (room <= 0 || !noteInput) return;
		noteInput.insertText([...normalizeNoteDraft(text)].slice(0, room).join(""));
	};

	let textarea: TextareaRenderable | undefined;
	let scroll: ScrollBoxRenderable | undefined;

	const respond = (requestId: RequestId, answer: PermissionAnswer) => {
		store.dispatch({ type: "ui_respond", requestId });
		options.session.respond(requestId, answer);
	};

	// Slash commands (spec 0012): built ins plus what cli contributes, one registry for the screen.
	let registry: Registry = buildRegistry([]);
	registry = buildRegistry(
		builtinCommands(() => registry),
		options.commands ?? [],
	);
	onMount(() => {
		for (const warning of registry.warnings) {
			store.dispatch({
				type: "ui_notice",
				level: "warning",
				code: "tui.command_skipped",
				text: warning,
			});
		}
	});
	const [inputText, setInputText] = createSignal("");
	// Prompt history (spec 0014 AC-4): cli's entries plus what is sent this session, oldest first.
	let historyEntries: readonly string[] = options.history?.entries ?? [];
	let historyCursor: HistoryCursor = HISTORY_START;
	const [browsing, setBrowsing] = createSignal(false);
	// The text a history step put in the input: its change event must not end browsing.
	let recalled: string | undefined;
	const showText = (text: string) => {
		recalled = text;
		textarea?.setText(text);
		textarea?.gotoBufferEnd();
		setInputText(text);
	};
	const onInputText = (text: string) => {
		if (text !== recalled) {
			recalled = undefined;
			setBrowsing(false);
		}
		setInputText(text);
	};
	const remember = (text: string) => {
		const trimmed = text.trim();
		historyCursor = HISTORY_START;
		setBrowsing(false);
		if (trimmed === "" || historyEntries.at(-1) === trimmed) return;
		historyEntries = [...historyEntries, trimmed];
		options.history?.append(trimmed);
	};
	const [suggestIndex, setSuggestIndex] = createSignal(0);
	const [suggestClosed, setSuggestClosed] = createSignal(false);
	const suggestions = createMemo(() =>
		suggestClosed() || browsing() ? [] : suggest(registry, inputText()),
	);
	createEffect(
		on(inputText, () => {
			setSuggestIndex(0);
			setSuggestClosed(false);
		}),
	);
	const [pick, setPick] = createSignal<PickState | undefined>(undefined);
	let pickResolve: ((value: unknown) => void) | undefined;
	const closePick = (value: unknown) => {
		const resolve = pickResolve;
		pickResolve = undefined;
		setPick(undefined);
		resolve?.(value);
	};
	// The effort bar (spec 0045 AC-9): its state, and the command waiting on it.
	const [effortBar, setEffortBar] = createSignal<EffortBarState | undefined>(
		undefined,
	);
	let effortResolve: ((value: EffortBarResult | undefined) => void) | undefined;
	const closeEffortBar = (value: EffortBarResult | undefined) => {
		const resolve = effortResolve;
		effortResolve = undefined;
		setEffortBar(undefined);
		resolve?.(value);
	};
	// The masked secret field (spec 0017 AC-5): the text lives only in this closure, the length in a signal.
	// `ask` reuses it unmasked: then the text is shown as typed.
	const [secret, setSecret] = createSignal<
		| {
				readonly title: string;
				readonly length: number;
				readonly shown?: string;
		  }
		| undefined
	>(undefined);
	let secretText = "";
	let secretMasked = true;
	let secretResolve: ((value: string | undefined) => void) | undefined;
	const syncSecret = () =>
		setSecret((s) =>
			s === undefined
				? s
				: {
						title: s.title,
						length: [...secretText].length,
						...(secretMasked ? {} : { shown: secretText }),
					},
		);
	const closeSecret = (value: string | undefined) => {
		const resolve = secretResolve;
		secretResolve = undefined;
		secretText = "";
		setSecret(undefined);
		resolve?.(value);
	};
	const addSecret = (text: string) => {
		const clean = text.replace(/[\r\n\t]/g, "");
		if (clean === "" || secret() === undefined) return;
		secretText += clean;
		syncSecret();
	};
	// Big pastes (spec: chat input) collapse into a `[Pasted text #n +N lines]` token in the input;
	// the real text goes in its place when the prompt is sent.
	let pasteSeq = 0;
	let pastes = new Map<number, string>();
	usePaste((event) => {
		if (secret() !== undefined) {
			event.preventDefault();
			addSecret(new TextDecoder().decode(event.bytes));
			return;
		}
		const text = new TextDecoder().decode(event.bytes).replace(/\r\n?/g, "\n");
		const picking = pick();
		if (picking !== undefined) {
			event.preventDefault();
			const first = text.split("\n")[0] ?? "";
			setPick({
				...picking,
				query: (picking.query ?? "") + first,
				selected: 0,
			});
			return;
		}
		if (head() !== undefined || railFocus() !== undefined) return;
		const lines = text.split("\n").length;
		if (lines < PASTE_COLLAPSE_LINES && text.length < PASTE_COLLAPSE_CHARS) {
			return;
		}
		event.preventDefault();
		pasteSeq += 1;
		pastes = new Map(pastes).set(pasteSeq, text);
		textarea?.insertText(pasteToken(pasteSeq, lines));
	});
	/** The prompt with every paste token put back as the text it stands for. */
	const expandPastes = (text: string): string =>
		pastes.size === 0 ? text : expandPasteTokens(text, pastes);
	onCleanup(() => closeSecret(undefined));
	onCleanup(() => closeEffortBar(undefined));
	/** A pick list, the secret field or the effort bar holds the keys in place of the input. */
	const modal = () =>
		pick() !== undefined || secret() !== undefined || effortBar() !== undefined;
	const commandContext: CommandContext = {
		print: (title, lines) =>
			store.dispatch({ type: "ui_output", title, lines }),
		notice: (level, text) =>
			store.dispatch({ type: "ui_notice", level, code: "tui.command", text }),
		submit: (text) => sendPrompt(text),
		quit: () => options.onQuit?.(),
		pick: <T,>(title: string, choices: readonly PickOption<T>[]) =>
			new Promise<T | undefined>((resolve) => {
				closePick(undefined);
				pickResolve = (value) => resolve(value as T | undefined);
				setPick({ title, options: choices, selected: 0 });
			}),
		secret: (title) =>
			new Promise<string | undefined>((resolve) => {
				closeSecret(undefined);
				closePick(undefined);
				secretResolve = resolve;
				secretText = "";
				secretMasked = true;
				setSecret({ title, length: 0 });
			}),
		ask: (title) =>
			new Promise<string | undefined>((resolve) => {
				closeSecret(undefined);
				closePick(undefined);
				secretResolve = resolve;
				secretText = "";
				secretMasked = false;
				setSecret({ title, length: 0, shown: "" });
			}),
		effort: (input) =>
			new Promise<EffortBarResult | undefined>((resolve) => {
				closeEffortBar(undefined);
				closeSecret(undefined);
				closePick(undefined);
				effortResolve = resolve;
				setEffortBar(openEffortBar(input));
			}),
		running: () => state().turn.status === "running",
		session: options.session,
		// The live model and window (spec 0020 AC-4), over the fixed start facts.
		get info() {
			const { contextWindow: _start, ...fixed } = options.info;
			const window = state().contextWindow;
			return {
				...fixed,
				model: state().model,
				...(window === undefined ? {} : { contextWindow: window }),
			};
		},
	};

	const sendPrompt = (text: string) => {
		if (text.trim() === "") return;
		store.dispatch({ type: "ui_submit", text });
		options.session.submit(text);
	};

	const runCommand = (name: string, args: string) => {
		const command = registry.byName.get(name);
		if (command === undefined) {
			commandContext.notice(
				"warning",
				`Unknown command /${name}. Type /help to see the commands.`,
			);
			return;
		}
		void Promise.resolve()
			.then(() => command.run(args, commandContext))
			.catch((error: unknown) => {
				options.logger.warn("command failed", {
					command: name,
					error: error instanceof Error ? error.message : String(error),
				});
				commandContext.notice(
					"warning",
					`/${name} failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			});
	};

	// spec 0023 AC-7: `pk --resume` opens with the /resume pick list.
	onMount(() => {
		const start =
			options.startCommand === undefined
				? undefined
				: parseCommandLine(options.startCommand);
		if (start !== undefined) runCommand(start.name, start.args);
	});

	const submit = (typed: string) => {
		if (state().permissions.length > 0 || modal()) return;
		const text = expandPastes(typed);
		// A trailing `\` continues the line in any terminal (spec 0014 AC-1).
		const continued = continuedLine(text);
		if (continued !== undefined) {
			textarea?.setText(continued);
			textarea?.gotoBufferEnd();
			return;
		}
		if (text.trim() === "") return;
		const command = parseCommandLine(text);
		if (command !== undefined) {
			remember(text);
			textarea?.setText("");
			setInputText("");
			runCommand(command.name, command.args);
			return;
		}
		if (state().submitting) return;
		remember(text);
		sendPrompt(text);
		textarea?.setText("");
		pastes = new Map();
	};

	/** Runs a command picked from the suggestion list, with no arguments. */
	const runSuggestion = (name: string) => {
		if (state().permissions.length > 0 || modal()) return;
		remember(`/${name}`);
		textarea?.setText("");
		setInputText("");
		runCommand(name, "");
	};

	/** Puts `@path ` at the end of the prompt and gives the keys back to the input. */
	const mention = (path: string) => {
		const text = textarea?.plainText ?? "";
		const next = `${text}${text === "" || text.endsWith(" ") ? "" : " "}@${path} `;
		textarea?.setText(next);
		textarea?.gotoBufferEnd();
		setInputText(next);
		explorer.closePreview();
		setRailFocus(undefined);
	};

	/** Runs what the selected chats row asks for. */
	const runChatAction = () => {
		const action = chats.action();
		switch (action.kind) {
			case "new":
				setRailFocus(undefined);
				runCommand("clear", "");
				return;
			case "open":
				if (state().turn.status === "running") {
					commandContext.notice(
						"warning",
						"Wait for the turn to end, or press Esc, then open another chat.",
					);
					return;
				}
				setRailFocus(undefined);
				void options.chats
					?.open(action.id)
					.then(() => chats.refresh())
					.catch((error: unknown) =>
						commandContext.notice(
							"warning",
							`Could not open that chat: ${error instanceof Error ? error.message : String(error)}`,
						),
					);
				return;
			case "none":
				setRailFocus(undefined);
				return;
			default: {
				const unreachable: never = action;
				return unreachable;
			}
		}
	};

	/** Keys while the file explorer has focus. True when the key was used. */
	const explorerKey = (key: KeyEvent): boolean => {
		const page = Math.max(1, centerHeight() - 6);
		if (explorer.preview() !== undefined) {
			switch (key.name) {
				case "escape":
					explorer.closePreview();
					return true;
				case "up":
				case "k":
					explorer.scrollPreview(-1);
					return true;
				case "down":
				case "j":
					explorer.scrollPreview(1);
					return true;
				case "pageup":
					explorer.scrollPreview(-page);
					return true;
				case "pagedown":
				case "space":
					explorer.scrollPreview(page);
					return true;
				default:
					break;
			}
		}
		if (key.sequence === "@" || key.name === "i") {
			const path = explorer.preview()?.path ?? explorer.selectedPath();
			if (path !== undefined) mention(path);
			return true;
		}
		switch (key.name) {
			case "escape":
				setRailFocus(undefined);
				return true;
			case "up":
			case "k":
				explorer.move(-1);
				return true;
			case "down":
			case "j":
				explorer.move(1);
				return true;
			case "pageup":
				explorer.move(-page);
				return true;
			case "pagedown":
				explorer.move(page);
				return true;
			case "home":
				explorer.moveTo(0);
				return true;
			case "end":
				explorer.moveTo(Number.MAX_SAFE_INTEGER);
				return true;
			case "return":
			case "kpenter":
			case "space":
				explorer.activate();
				return true;
			case "right":
			case "l":
				explorer.expand();
				return true;
			case "left":
			case "h":
				explorer.collapse();
				return true;
			case "tab":
				if (layout().right) setRailFocus("chats");
				return true;
			default:
				return true;
		}
	};

	/** Keys while the chats rail has focus. */
	const chatsKey = (key: KeyEvent): boolean => {
		switch (key.name) {
			case "escape":
				setRailFocus(undefined);
				return true;
			case "up":
			case "k":
				chats.move(-1);
				return true;
			case "down":
			case "j":
				chats.move(1);
				return true;
			case "home":
				chats.moveTo(0);
				return true;
			case "end":
				chats.moveTo(Number.MAX_SAFE_INTEGER);
				return true;
			case "n":
				chats.moveTo(0);
				runChatAction();
				return true;
			case "return":
			case "kpenter":
			case "space":
				runChatAction();
				return true;
			case "tab":
				if (layout().left || layout().right) setRailFocus("files");
				return true;
			default:
				return true;
		}
	};

	const onExplorerClick = (index: number) => {
		if (head() !== undefined || modal()) return;
		setRailFocus("files");
		explorer.moveTo(index);
		explorer.activate();
	};
	const onChatClick = (index: number) => {
		if (head() !== undefined || modal()) return;
		const same = railFocus() === "chats" && chats.cursor() === index;
		setRailFocus("chats");
		chats.moveTo(index);
		if (same) runChatAction();
	};

	const take = (key: KeyEvent) => {
		key.preventDefault();
		key.stopPropagation();
	};

	// Scrolling (AC-17): follow new content at the bottom; scrolled up, mark it with `↓ new`.
	const [newBelow, setNewBelow] = createSignal(false);
	const atBottom = (): boolean => {
		if (!scroll) return true;
		return scroll.scrollTop + scroll.viewport.height >= scroll.scrollHeight - 1;
	};
	const onScrolled = () => {
		if (atBottom()) setNewBelow(false);
	};
	const onContentGrew = () => {
		if (!atBottom()) setNewBelow(true);
	};
	const toEnd = () => {
		scroll?.scrollTo(Number.POSITIVE_INFINITY);
		setNewBelow(false);
	};
	// Resize keeps the item at the top of the view, and its row offset, when you are scrolled up.
	createEffect(
		on(
			() => [dims().width, dims().height, layout().centerWidth],
			() => {
				const box = scroll;
				if (!box || atBottom()) return;
				const top = box.scrollTop;
				const item = box
					.getChildren()
					.find((child) => child.y - box.content.y + child.height > top);
				if (!item) return;
				const release = box.anchor(item);
				box.afterLayout(release);
			},
			{ defer: true },
		),
	);

	// Copy (AC-18): a finished selection goes to the clipboard through `copy` (OSC 52 by default).
	const copy =
		options.copy ?? ((text: string) => renderer.copyToClipboardOSC52(text));
	const [flash, setFlash] = createSignal<string | undefined>(undefined);
	let flashTimer: TimerHandle | undefined;
	let warnedCopy = false;
	onCleanup(() => {
		if (flashTimer !== undefined) clock.clearTimeout(flashTimer);
	});
	/** A short footer message that fades: never a transcript notice, so repeats cannot pile up. */
	const showFlash = (text: string): void => {
		setFlash(text);
		if (flashTimer !== undefined) clock.clearTimeout(flashTimer);
		flashTimer = clock.setTimeout(() => {
			flashTimer = undefined;
			setFlash(undefined);
		}, COPY_FLASH_MS);
	};
	useSelectionHandler((selection) => {
		const text = selection.getSelectedText();
		const inTmux = (options.env.TMUX ?? "") !== "";
		const decision = decideCopy({
			text,
			osc52: renderer.capabilities?.osc52_support ?? "unknown",
			inTmux,
			// Asked only for a real copy inside tmux: it runs a short `tmux show-options`.
			tmuxPassthrough:
				(text !== "" && inTmux ? options.tmuxPassthrough?.() : undefined) ??
				"unknown",
			warned: warnedCopy,
		});
		switch (decision.kind) {
			case "none":
				return;
			case "unsupported":
				if (decision.notice) {
					warnedCopy = true;
					store.dispatch({
						type: "ui_notice",
						level: "warning",
						code: "tui.copy_unsupported",
						text: decision.notice,
					});
				}
				return;
			case "too_large":
				store.dispatch({
					type: "ui_notice",
					level: "warning",
					code: "tui.copy_too_large",
					text: `selection not copied: ${decision.chars} characters is over the ${COPY_MAX_CHARS} limit`,
				});
				return;
			case "send": {
				if (!copy(decision.text)) return;
				showFlash(`copy sent (${[...decision.text].length} chars)`);
				return;
			}
			default: {
				const unreachable: never = decision;
				return unreachable;
			}
		}
	});

	useKeyboard((key) => {
		if (key.eventType === "release") return;
		if (key.ctrl && key.name === "c") {
			take(key);
			options.onQuit?.();
			return;
		}
		if (key.ctrl && key.name === "z") {
			take(key);
			options.onSuspend?.();
			return;
		}
		if (layout().tooSmall) {
			take(key);
			return;
		}
		// The secret field takes every key but Ctrl+C and Ctrl+Z (spec 0017 AC-5).
		if (secret() !== undefined) {
			take(key);
			if (key.name === "escape") closeSecret(undefined);
			else if (key.name === "return") closeSecret(secretText);
			else if (key.name === "backspace") {
				secretText = [...secretText].slice(0, -1).join("");
				syncSecret();
			} else if (
				!key.ctrl &&
				!key.meta &&
				key.sequence.length === 1 &&
				key.sequence >= " "
			)
				addSecret(key.sequence);
			return;
		}
		// The effort bar takes every key but Ctrl+C and Ctrl+Z (spec 0045 AC-10, AC-11).
		const bar = effortBar();
		if (bar !== undefined) {
			take(key);
			const outcome = effortKey(bar, key.name);
			if (outcome.kind === "move") setEffortBar(outcome.state);
			else if (outcome.kind === "close") closeEffortBar(outcome.result);
			return;
		}
		// An open pick list takes every key but Ctrl+C and Ctrl+Z (spec 0012).
		const picking = pick();
		if (picking !== undefined) {
			take(key);
			const visible = filterPick(picking.options, picking.query);
			const count = visible.length;
			const query = picking.query ?? "";
			if (key.name === "escape") {
				if (query !== "") setPick({ ...picking, query: "", selected: 0 });
				else closePick(undefined);
			} else if (key.name === "up" && count > 0)
				setPick({
					...picking,
					selected: (picking.selected - 1 + count) % count,
				});
			else if (key.name === "down" && count > 0)
				setPick({ ...picking, selected: (picking.selected + 1) % count });
			else if (key.name === "pageup" && count > 0)
				setPick({ ...picking, selected: Math.max(0, picking.selected - 10) });
			else if (key.name === "pagedown" && count > 0)
				setPick({
					...picking,
					selected: Math.min(count - 1, picking.selected + 10),
				});
			else if ((key.name === "return" || key.name === "kpenter") && count > 0)
				closePick(visible[picking.selected]?.value);
			else if (key.name === "backspace" && query !== "")
				setPick({
					...picking,
					query: [...query].slice(0, -1).join(""),
					selected: 0,
				});
			else if (
				!key.ctrl &&
				!key.meta &&
				key.sequence.length === 1 &&
				key.sequence >= " "
			)
				setPick({ ...picking, query: query + key.sequence, selected: 0 });
			return;
		}
		// The rails: Ctrl+E (or F3) for files, Ctrl+S (or F4) for chats; again or Esc gives keys back.
		if (head() === undefined) {
			const wantFiles = (key.ctrl && key.name === "e") || key.name === "f3";
			const wantChats = (key.ctrl && key.name === "s") || key.name === "f4";
			if (wantFiles || wantChats) {
				take(key);
				const target = wantFiles ? "files" : "chats";
				if (railFocus() === target) {
					setRailFocus(undefined);
					return;
				}
				if (railsHidden()) setRailsHidden(false);
				const room = layoutFor({
					width: dims().width,
					height: dims().height,
					railsHidden: false,
				});
				// Narrower than both rails: files borrow the right rail's place, so nothing is lost.
				if (!room.left && !room.right) {
					showFlash("widen to 100 columns for the rails");
					return;
				}
				setRailFocus(target);
				if (target === "files") explorer.start();
				else chats.refresh();
				return;
			}
			const focus = railFocus();
			if (
				focus !== undefined &&
				!key.ctrl &&
				!key.meta &&
				!(key.name === "tab" && key.shift)
			) {
				if (focus === "files" ? explorerKey(key) : chatsKey(key)) {
					take(key);
					return;
				}
			}
		}
		// The suggestion list (spec 0012 AC-4): Up, Down and Tab while it shows; Esc closes it.
		const shown = suggestions();
		if (shown.length > 0 && head() === undefined) {
			if (key.name === "up" || key.name === "down") {
				take(key);
				const step = key.name === "up" ? -1 : 1;
				setSuggestIndex((i) => (i + step + shown.length) % shown.length);
				return;
			}
			if (key.name === "tab" && !key.shift) {
				take(key);
				const chosen = shown[suggestIndex()];
				if (chosen !== undefined) {
					textarea?.setText(`/${chosen.name} `);
					textarea?.gotoBufferEnd();
				}
				return;
			}
			if (key.name === "escape") {
				take(key);
				setSuggestClosed(true);
				return;
			}
			// Enter runs the highlighted command, like Claude Code and opencode do.
			if ((key.name === "return" || key.name === "kpenter") && !key.shift) {
				take(key);
				const chosen = shown[suggestIndex()];
				if (chosen !== undefined) runSuggestion(chosen.name);
				return;
			}
		}
		const open = head();
		// While the note field is open, the input takes every key except these (spec 0006 AC-6).
		if (open && noteOpen()) {
			if (key.name === "return") {
				take(key);
				const note = cleanNote(noteInput?.value ?? draft);
				respond(
					open.requestId,
					note === "" ? { decision: "deny" } : { decision: "deny", note },
				);
				return;
			}
			if (key.name === "escape") {
				take(key);
				setNoteOpen(false);
				return;
			}
			if (key.name === "pageup" || key.name === "pagedown") {
				take(key);
				const page = Math.max(
					1,
					(scroll?.viewport.height ?? centerHeight()) - 2,
				);
				scroll?.scrollBy(key.name === "pageup" ? -page : page);
				return;
			}
			if (key.name === "tab" && key.shift) take(key);
			return;
		}
		// Esc stops the running turn wherever it is: streaming, a tool, a permission prompt (spec 0014 AC-5).
		if (key.name === "escape" && state().turn.status === "running") {
			take(key);
			options.session.interrupt();
			return;
		}
		// Up on the first line and Down on the last step through history (spec 0014 AC-4).
		if (
			open === undefined &&
			textarea !== undefined &&
			(key.name === "up" || key.name === "down") &&
			!key.ctrl &&
			!key.meta &&
			!key.shift
		) {
			const row = textarea.logicalCursor.row;
			const text = textarea.plainText;
			const step =
				key.name === "up" && row === 0
					? historyUp(historyEntries, historyCursor, text)
					: key.name === "down" && row >= textarea.lineCount - 1
						? historyDown(historyEntries, historyCursor)
						: undefined;
			if (step !== undefined) {
				take(key);
				historyCursor = step.cursor;
				setBrowsing(step.cursor.index !== undefined);
				showText(step.text);
				return;
			}
		}
		// Shift+Tab steps the mode from the session's own getter, so fast presses never skip (AC-10).
		if (key.name === "tab" && key.shift) {
			take(key);
			if (open && clock.now() < guardUntil()) return;
			options.session.setMode(
				nextMode(options.session.mode, options.info.skipAllAvailable),
			);
			return;
		}
		if (key.ctrl && key.name === "o") {
			take(key);
			store.dispatch({ type: "ui_tool_output_toggle" });
			return;
		}
		if ((key.ctrl && key.name === "b") || key.name === "f2") {
			take(key);
			setRailsHidden((hidden) => !hidden);
			return;
		}
		if (key.name === "pageup" || key.name === "pagedown") {
			take(key);
			const page = Math.max(1, (scroll?.viewport.height ?? centerHeight()) - 2);
			scroll?.scrollBy(key.name === "pageup" ? -page : page);
			return;
		}
		if (open) {
			take(key);
			if (clock.now() < guardUntil()) return;
			if (key.ctrl || key.meta) return;
			const name = key.name.toLowerCase();
			if (name === NOTE_KEY) {
				draft = "";
				setNoteOpen(true);
				return;
			}
			const answer = ANSWERS[name];
			if (answer) respond(open.requestId, answer);
			return;
		}
		const empty = (textarea?.plainText ?? "") === "";
		if (empty && (key.name === "home" || key.name === "end")) {
			take(key);
			if (key.name === "home") scroll?.scrollTo(0);
			else toEnd();
		}
	});

	const highlighter =
		options.highlight === undefined
			? undefined
			: createHighlighter(options.highlight.dataPath);
	onCleanup(() => {
		highlighter?.destroy().catch((error: unknown) => {
			options.logger.debug("tui.highlight_destroy_failed", {
				error: String(error),
			});
		});
	});
	const hud: Hud = {
		theme,
		glyphs,
		store,
		clock,
		options,
		now,
		frame,
		...(highlighter === undefined ? {} : { highlighter }),
	};
	const width = () => layout().centerWidth;

	return (
		<HudProvider value={hud}>
			<box
				width={dims().width}
				height={dims().height}
				flexDirection="column"
				backgroundColor={theme().canvasBg}
			>
				<Header width={dims().width} />
				<box flexDirection="row" flexGrow={1}>
					<Show when={layout().left}>
						<LeftRail
							height={centerHeight()}
							explorer={explorer}
							explorerFocused={railFocus() === "files"}
							onExplorerClick={onExplorerClick}
						/>
						<box width={RAIL_GAP} />
					</Show>
					<box flexDirection="column" width={width()}>
						<box flexGrow={1} flexDirection="column">
							<Show when={heroVisible()}>
								<box
									position="absolute"
									left={0}
									top={0}
									width="100%"
									height="100%"
								>
									<Hero
										width={width()}
										height={Math.max(1, transcriptRows())}
										cursor={cursorOn(heroNow())}
										art={artMode()}
										drawing={heroDrawing}
									/>
								</box>
							</Show>
							<scrollbox
								ref={(el: ScrollBoxRenderable) => {
									scroll = el;
								}}
								flexGrow={1}
								stickyScroll={true}
								verticalScrollbarOptions={{
									visible: false,
									onChange: onScrolled,
								}}
								contentOptions={{ onSizeChange: onContentGrew }}
								horizontalScrollbarOptions={{ visible: false }}
								stickyStart="bottom"
							>
								<TranscriptItems width={width()} />
							</scrollbox>
							<Show when={explorer.preview()}>
								{(p: Accessor<FilePreview>) => (
									<box
										position="absolute"
										left={0}
										top={0}
										width="100%"
										height="100%"
									>
										<PreviewPane
											preview={p()}
											width={width()}
											height={Math.max(4, transcriptRows() + 1)}
										/>
									</box>
								)}
							</Show>
							<Show when={newBelow()}>
								<box position="absolute" right={1} bottom={0} height={1}>
									<text selectable={false}>
										<Words tone="textDim">{`${glyphs.newBelow} new`}</Words>
									</text>
								</box>
							</Show>
						</box>
						<Show
							when={state().turn.status === "running" && head() === undefined}
						>
							<BusyLine width={width()} />
						</Show>
						<Show when={head()}>
							{(request: Accessor<PendingPermission>) => (
								<PermissionPanel
									request={request()}
									queued={state().permissions.length}
									width={width()}
									maxHeight={Math.max(PERMISSION_FIXED_ROWS, bottomMax())}
									listening={listening()}
									note={{
										get open() {
											return noteOpen();
										},
										onInput: onNoteInput,
										onPaste: onNotePaste,
										ref: (el) => {
											noteInput = el;
										},
									}}
								/>
							)}
						</Show>
						<Show when={head() === undefined && suggestions().length > 0}>
							<Suggestions
								items={suggestions()}
								selected={suggestIndex()}
								width={width()}
							/>
						</Show>
						<Show when={head() === undefined ? pick() : undefined}>
							{(p: Accessor<PickState>) => (
								<PickPanel pick={p()} width={width()} />
							)}
						</Show>
						<Show when={head() === undefined ? effortBar() : undefined}>
							{(bar: Accessor<EffortBarState>) => (
								<EffortBar bar={bar()} width={width()} />
							)}
						</Show>
						<Show when={head() === undefined ? secret() : undefined}>
							{(
								sec: Accessor<{
									title: string;
									length: number;
									shown?: string;
								}>,
							) => (
								<SecretPanel
									title={sec().title}
									length={sec().length}
									{...(sec().shown === undefined ? {} : { shown: sec().shown })}
									width={width()}
								/>
							)}
						</Show>
						<InputPanel
							width={width()}
							maxHeight={bottomMax()}
							focused={
								head() === undefined &&
								!modal() &&
								!layout().tooSmall &&
								railFocus() === undefined
							}
							visible={head() === undefined && !modal()}
							onSubmit={submit}
							onText={onInputText}
							ref={(el) => {
								textarea = el;
							}}
						/>
					</box>
					<Show when={layout().right}>
						<box width={RAIL_GAP} />
						<Show
							when={!layout().left && railFocus() === "files"}
							fallback={
								<RightRail
									height={centerHeight()}
									chats={chats}
									chatsFocused={railFocus() === "chats"}
									onChatClick={onChatClick}
								/>
							}
						>
							<LeftRail
								height={centerHeight()}
								explorer={explorer}
								explorerFocused
								onExplorerClick={onExplorerClick}
								side="right"
							/>
						</Show>
					</Show>
				</box>
				<Footer width={dims().width} flash={flash()} />
				<Show when={layout().tooSmall}>
					<TooSmall
						width={dims().width}
						height={dims().height}
						minWidth={MIN_WIDTH}
						minHeight={MIN_HEIGHT}
					/>
				</Show>
			</box>
		</HudProvider>
	);
}

/**
 * Renderer settings shared by the real screen and the test mount. `autoFocus` is off because focus
 * belongs to the shell alone (AC-7): OpenTUI's default focuses the nearest focusable parent on every
 * click, so a click in the transcript would move focus to the scrollbox and strand the input.
 */
export const TUI_RENDERER_CONFIG = {
	useMouse: true,
	autoFocus: false,
} as const;

/**
 * Starts the full screen UI on `options.session` (spec 0003). `cli` owns the process: Ctrl+C calls
 * `onQuit`, Ctrl+Z calls `onSuspend`, and the handle closes the screen and restores the terminal.
 */
export async function startTui(
	options: TuiOptions,
): Promise<TuiHandle<TuiExit>> {
	const term = nativeColorTerm(options.env);
	const { handle } = await openScreen(
		() => () => <TuiApp options={options} />,
		(): TuiExit => ({ reason: "quit" }),
		{
			...TUI_RENDERER_CONFIG,
			// 16 colors: OpenTUI writes palette slots as `38;5;N` only for a 256 color TERM (AC-3).
			...(term ? { environment: { TERM: term } } : {}),
		},
	);
	return handle;
}
