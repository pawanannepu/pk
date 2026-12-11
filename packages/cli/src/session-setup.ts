import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
	type AgentSession,
	createAgentSession,
	DEFAULT_MAX_TURNS,
	type EffortChoice,
	type HookPort,
	localDate,
	type PromptContext,
} from "@pk/agent";
import {
	appendJsonl,
	atomicWriteFile,
	createIdFactory,
	ensurePrivateDir,
	type Logger,
	PRIVATE_FILE,
	sha256Hex,
} from "@pk/env";
import {
	compileRules,
	type StartMode,
	type StartNotice,
} from "@pk/permissions";
import { type KeyLookup, type ModelInfo, modelInfo } from "@pk/provider";
import {
	type EffortLevel,
	formatModelRef,
	type ModelRef,
	type NewId,
	type Settings,
} from "@pk/schema";
import {
	createBashTool,
	createWebFetchTool,
	createWebSearchTool,
	editFileTool,
	type FileSystem,
	globTool,
	grepTool,
	listDirTool,
	type MemoryHeader,
	type MemoryStore,
	memoryTool,
	nodeCommandRunner,
	readFileTool,
	searchBackend,
	type Tool,
	todoWriteTool,
	writeFileTool,
} from "@pk/tools";
import { keyEnvNames, scrubEnv } from "./command-env.ts";
import { createUsageLedger } from "./cost.ts";
import type { KeyCache } from "./keychain.ts";
import type { ModelCommandDeps } from "./model-command.ts";
import type { ModelDirectory } from "./model-directory.ts";
import {
	BUILTIN_PROVIDERS,
	createProviderRegistry,
	createSetTimer,
	createSleep,
	loadFakeScript,
} from "./providers.ts";
import {
	type SandboxProbe,
	type SandboxSetup,
	sandboxSetup,
} from "./sandbox-setup.ts";
import {
	createSessionWriter,
	type SessionFiles,
	type SessionWriter,
} from "./session-store.ts";
import { keyMissing, SETUP_MODEL, setupProvider } from "./setup.ts";

/** The `FileSystem` port tools read through, from `node:fs/promises`. Errors keep their Node `code`. */
export function nodeFileSystem(): FileSystem {
	return {
		realpath: (path) => realpath(path),
		stat: async (path) => {
			const s = await stat(path);
			return {
				kind: s.isFile() ? "file" : s.isDirectory() ? "directory" : "other",
				size: s.size,
				mtimeMs: s.mtimeMs,
			};
		},
		readFile: (path) => readFile(path),
		// Atomic, and an existing file keeps its permission bits (spec 0007).
		writeFile: async (path, data) => {
			const mode = await stat(path).then(
				(s) => s.mode & 0o7777,
				() => 0o644,
			);
			await atomicWriteFile(path, data, { mode });
		},
		removeFile: (path) => unlink(path),
		readdir: async (path) =>
			(await readdir(path, { withFileTypes: true })).map((entry) => ({
				name: entry.name,
				kind: entry.isFile()
					? "file"
					: entry.isDirectory()
						? "directory"
						: entry.isSymbolicLink()
							? "symlink"
							: "other",
			})),
	};
}

/** The web tools' `fetch` (spec 0036). */
const webFetch = (url: string, init: RequestInit): Promise<Response> =>
	fetch(url, init);

/** What `prepareSession` needs from the composition root. */
export interface SessionSetupInput {
	readonly settings: Settings;
	/** The project root, as a real path. */
	readonly projectRoot: string;
	readonly getEnv: (name: string) => string | undefined;
	/** The whole process environment, scrubbed for the commands pk runs (spec 0008 AC-7). */
	readonly processEnv: Readonly<Record<string, string | undefined>>;
	readonly userSettingsPath: string;
	readonly logger: Logger;
	/** From `resolveStartMode` (spec 0006 AC-7). */
	readonly startMode: StartMode;
	/** Saved keys from the OS keychain, cached for the process (spec 0017 AC-6, AC-7). */
	readonly keys?: KeyCache;
	/** The system prompt version (spec 0016); the latest when absent. */
	readonly promptVersion?: number;
	/** Where sessions and cost records are saved (spec 0023). Absent: nothing is saved (tests). */
	readonly store?: {
		/** `<state>/sessions/<projectKey>`. */
		readonly sessionsDir: string;
		/** `<state>/costs`. */
		readonly costsDir: string;
		readonly cwd: string;
		readonly pkVersion: string;
		readonly files: SessionFiles;
	};
	/** The machine facts the command sandbox needs (spec 0031). Absent: no sandbox (tests). */
	readonly sandbox?: SandboxProbe;
	/** Tools from MCP servers (spec 0035), after pk's own. */
	readonly extraTools?: readonly Tool[];
	/** The hook port (spec 0034), and start notices about hooks. Absent: no hooks. */
	readonly hooks?: {
		readonly port: HookPort;
		readonly notices: readonly StartNotice[];
	};
	/** Instruction files and the environment snapshot, with their notices (spec 0015). */
	readonly context?: {
		readonly context: PromptContext;
		readonly notices: readonly StartNotice[];
	};
	/**
	 * Bare `pk` (spec 0042 AC-1): with no main model, open on the stand in model instead of throwing
	 * `provider.no_model`, and report what setup is owed. `pk -p` leaves it off.
	 */
	readonly allowSetup?: boolean;
	/**
	 * What pk knows about a model, from the live model directory (context window, tools and real
	 * prices). Read lazily at each call, so prices fetched after start still price the next call.
	 */
	readonly infoFor?: (ref: ModelRef) => ModelInfo;
	/** The `--effort` flag: the main model's effort for this run, never saved (spec 0045 AC-13). */
	readonly effort?: EffortLevel;
	/** Long term memory: the store the `memory` tool uses, and the notes saved so far. */
	readonly memory?: {
		readonly store: MemoryStore;
		readonly notes: readonly MemoryHeader[];
	};
}

/** The flag or saved effort for a model (spec 0045 AC-6). Pure. */
export function effortFromSettings(
	ref: ModelRef,
	settings: Settings,
	flag: EffortLevel | undefined,
): EffortChoice | undefined {
	if (flag !== undefined) return { level: flag, scope: "run" };
	const saved = settings.effort?.[formatModelRef(ref)];
	return saved === undefined ? undefined : { level: saved, scope: "saved" };
}

/** A session ready for the screen, the model it talks to, and what pk knows about that model. */
export interface PreparedSession {
	readonly session: AgentSession;
	readonly model: ModelRef;
	/** Absent for the fake provider (`PK_FAKE_SCRIPT`). */
	readonly info?: ModelInfo;
	/** The session file writer, when `store` was given. */
	readonly writer?: SessionWriter;
	readonly newId: NewId;
	/**
	 * Owed setup, only with `allowSetup` (spec 0042 AC-2): `model` when none is set (the session runs on
	 * `SETUP_MODEL`), `key` when the main model's provider has no key.
	 */
	readonly setup?: "model" | "key";
	/**
	 * The saved main model when its provider has no key (`setup` is `key`): the session runs on
	 * `SETUP_MODEL`, shown as no model, and `/login` for that provider switches back to it.
	 */
	readonly waiting?: ModelRef;
}

/**
 * The start notices about the main model (spec 0018 AC-7): a warning when it cannot call tools, and
 * an info notice when pk does not know its context window.
 */
export function modelNotices(
	ref: ModelRef,
	info: ModelInfo,
): readonly StartNotice[] {
	const name = `${ref.provider}/${ref.model}`;
	return [
		...(info.tools
			? []
			: [
					{
						level: "warning" as const,
						code: "model.no_tools",
						text: `${name} does not support tool calling; pk can only chat with it.`,
					},
				]),
		...(info.known
			? []
			: [
					{
						level: "info" as const,
						code: "model.unknown",
						text: `pk does not know the context window of ${name}; it compacts as if it were ${Math.round(info.contextWindow / 1000)}k. Set contextWindow under models in your settings.`,
					},
				]),
	];
}

/**
 * Steps 3 to 6 of spec 0005 AC-16, in order: `loadFakeScript`, the registry, `mainModel()`,
 * `providerFor(main)`. Then builds the session. Any `ProviderError` is thrown for the caller to print
 * as `pk: <message>`. A missing API key is not checked here: the first turn reports it.
 */
export async function prepareSession(
	input: SessionSetupInput,
): Promise<PreparedSession> {
	const fakeScript = await loadFakeScript(input.getEnv, (path) =>
		readFile(path, "utf8"),
	);
	const newId = createIdFactory({
		now: Date.now,
		randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
	});
	const registry = createProviderRegistry(input.settings, {
		getEnv: input.getEnv,
		newId,
		logger: input.logger,
		sleep: createSleep((fire, ms) => setTimeout(fire, ms), clearTimeout),
		random: Math.random,
		now: Date.now,
		setTimer: createSetTimer((fire, ms) => setTimeout(fire, ms), clearTimeout),
		userSettingsPath: input.userSettingsPath,
		...(input.keys === undefined ? {} : { keychain: input.keys.lookup }),
		...(fakeScript === undefined ? {} : { fakeScript }),
	});
	const keyNames = keyEnvNames(input.settings, BUILTIN_PROVIDERS);
	const secrets = (): readonly string[] => [
		...keyNames.flatMap((name) => {
			const value = input.getEnv(name);
			return value === undefined ? [] : [value];
		}),
		...(input.keys?.keys() ?? []),
	];
	const sandbox: SandboxSetup =
		input.sandbox === undefined
			? { kind: "off" }
			: sandboxSetup(input.settings, input.projectRoot, input.sandbox);
	const sandboxNotices =
		sandbox.kind === "unavailable"
			? [
					{
						level: "warning" as const,
						code: "sandbox.unavailable",
						text: sandbox.notice,
					},
				]
			: [];
	const bashTool = createBashTool({
		run: nodeCommandRunner(),
		shell: existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh",
		env: scrubEnv(input.processEnv, keyNames),
		secrets: () => secrets(),
		...(sandbox.kind === "on" ? { sandbox: { prefix: sandbox.prefix } } : {}),
	});
	const compiled = compileRules(input.settings.permissions ?? {});
	const ruleNotices = compiled.bad.map((rule) => ({
		level: "warning" as const,
		code: "permissions.bad_rule",
		text: `The permission rule "${rule}" does not parse and was skipped. Write it as tool or tool(pattern).`,
	}));
	// spec 0042 AC-1: bare pk opens without a model; /setup picks one.
	const needsModel =
		input.allowSetup === true &&
		fakeScript === undefined &&
		input.settings.model?.main === undefined;
	// Live facts and prices from the model directory when cli passes it, else the catalog.
	const infoFor =
		input.infoFor ?? ((ref: ModelRef) => modelInfo(ref, input.settings.models));
	const model = needsModel ? SETUP_MODEL : registry.mainModel();
	const provider = needsModel ? setupProvider() : registry.providerFor(model);
	const setup: "model" | "key" | undefined = needsModel
		? "model"
		: input.allowSetup === true &&
				fakeScript === undefined &&
				keyMissing(
					input.settings,
					model.provider,
					input.getEnv,
					input.keys?.lookup,
				)
			? "key"
			: undefined;
	// The saved main model has no key: show no model until `/login` brings it back (`waiting`).
	const waiting = setup === "key" ? model : undefined;
	const runModel = waiting === undefined ? model : SETUP_MODEL;
	const runProvider = waiting === undefined ? provider : setupProvider();
	const info =
		fakeScript === undefined && !needsModel && waiting === undefined
			? infoFor(model)
			: undefined;
	// spec 0023 AC-3: the session file writer, fed by the agent's recording tap.
	const writer =
		input.store === undefined
			? undefined
			: createSessionWriter({
					dir: input.store.sessionsDir,
					cwd: input.store.cwd,
					projectRoot: input.projectRoot,
					pkVersion: input.store.pkVersion,
					model: runModel,
					newId,
					now: () => new Date(),
					sha256: sha256Hex,
					files: input.store.files,
					secrets,
					logger: input.logger,
				});
	const session = createAgentSession({
		provider: runProvider,
		model: runModel,
		...(fakeScript === undefined && !needsModel
			? { priceInfo: (ref: ModelRef) => infoFor(ref) }
			: {}),
		tools: [
			readFileTool,
			globTool,
			grepTool,
			listDirTool,
			writeFileTool,
			editFileTool,
			bashTool,
			todoWriteTool,
			...(input.memory === undefined ? [] : [memoryTool(input.memory.store)]),
			createWebFetchTool({ fetch: webFetch }),
			createWebSearchTool({
				fetch: webFetch,
				backend: searchBackend(input.settings.web, input.getEnv),
			}),
			...(input.extraTools ?? []),
		],
		fs: nodeFileSystem(),
		...(input.memory === undefined
			? {}
			: { memory: { notes: input.memory.notes } }),
		projectRoot: input.projectRoot,
		today: localDate(
			Date.now(),
			Intl.DateTimeFormat().resolvedOptions().timeZone,
		),
		maxTurns: input.settings.limits?.maxTurns ?? DEFAULT_MAX_TURNS,
		newId,
		now: Date.now,
		logger: input.logger,
		mode: input.startMode.mode,
		skipAllAvailable: input.startMode.skipAllAvailable,
		notices: [
			...(info === undefined ? [] : modelNotices(model, info)),
			...input.startMode.notices,
			...ruleNotices,
			...sandboxNotices,
			...(input.hooks?.notices ?? []),
			...(input.context?.notices ?? []),
		],
		...(input.hooks === undefined ? {} : { hooks: input.hooks.port }),
		rules: compiled.rules,
		subagents: true,
		...(info === undefined ? {} : { modelInfo: info }),
		...(writer === undefined || input.store === undefined
			? {}
			: {
					record: writer.record,
					onUsage: createUsageLedger({
						dir: input.store.costsDir,
						project: input.projectRoot,
						sessionId: writer.sessionId,
						now: () => new Date(),
						logger: input.logger,
					}),
				}),
		// spec 0045 AC-6: the flag for this run, else the saved choice for that model.
		effortFor: (ref) => effortFromSettings(ref, input.settings, input.effort),
		// spec 0020 AC-1: /model switches through the same registry; roles come from settings.
		resolveModel: (ref) => {
			if (formatModelRef(ref) === formatModelRef(SETUP_MODEL)) {
				return { provider: setupProvider() };
			}
			const next = registry.providerFor(ref);
			return fakeScript === undefined
				? { provider: next, info: infoFor(ref) }
				: { provider: next };
		},
		roles: {
			...(input.settings.model?.summarize === undefined
				? {}
				: { summarize: input.settings.model.summarize }),
			...(input.settings.model?.subagent === undefined
				? {}
				: { subagent: input.settings.model.subagent }),
			// spec 0043: the auto mode reviewer; unset reviews with the main model.
			...(input.settings.model?.review === undefined
				? {}
				: { review: input.settings.model.review }),
		},
		...(input.context === undefined ? {} : { context: input.context.context }),
		...(input.promptVersion === undefined
			? {}
			: { promptVersion: input.promptVersion }),
	});
	return {
		session,
		model: runModel,
		...(waiting === undefined ? {} : { waiting }),
		newId,
		...(info === undefined ? {} : { info }),
		...(writer === undefined ? {} : { writer }),
		...(setup === undefined ? {} : { setup }),
	};
}

/** Closes the session, waiting at most `ms` (1 s by default) so a stuck turn never holds up an exit. */
export async function closeWithin(
	session: Pick<AgentSession, "close">,
	ms = 1000,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, ms);
	});
	try {
		await Promise.race([session.close(), timeout]);
	} finally {
		clearTimeout(timer);
	}
}

/** What `modelCommandDeps` reads. */
export interface ModelCommandInput {
	readonly settings: Settings;
	readonly projectRoot: string;
	readonly home: string;
	readonly userSettingsPath: string;
	readonly getEnv: (name: string) => string | undefined;
	readonly read: (path: string) => Promise<string | undefined>;
	/** Saved keys: an env sourced provider with a key in the keychain is usable too (spec 0042 AC-5). */
	readonly keys?: KeyLookup;
	/** The live model directory: `/model` lists what each usable provider's API returns. */
	readonly directory: ModelDirectory;
}

/**
 * The `/model` wiring (spec 0020 AC-5, AC-7): choices go to `.pk/settings.local.json`, or the user
 * file when the project root is the home folder. A provider is usable when it is configured or a
 * preset and has a key source that may hold a key (an env variable that is set, or the keychain) or
 * needs none.
 */
export function modelCommandDeps(input: ModelCommandInput): ModelCommandDeps {
	const atHome = resolve(input.projectRoot) === resolve(input.home);
	const providers = { ...BUILTIN_PROVIDERS, ...input.settings.providers };
	return {
		settings: input.settings,
		choiceFile: atHome
			? input.userSettingsPath
			: join(input.projectRoot, ".pk", "settings.local.json"),
		savedFor: atHome ? "you" : "this project",
		files: {
			read: input.read,
			write: (path, text) => atomicWriteFile(path, text),
		},
		usable: (provider) => {
			const entry = providers[provider];
			if (entry === undefined) return false;
			const source = entry.apiKey;
			if (source === undefined) return true;
			if (!("env" in source)) return true;
			if (input.getEnv(source.env) !== undefined) return true;
			return input.keys !== undefined && input.keys(provider).kind === "found";
		},
		providers: Object.keys(providers),
		directory: input.directory,
		infoFor: (ref) => input.directory.infoFor(ref),
	};
}

/** The session store's files on `node:fs` (spec 0023 AC-3): `0600` files in `0700` folders. */
export function nodeSessionFiles(): SessionFiles {
	const missing = (error: unknown): boolean =>
		typeof error === "object" &&
		error !== null &&
		Reflect.get(error, "code") === "ENOENT";
	return {
		append: async (path, record) => {
			await ensurePrivateDir(dirname(path));
			await appendJsonl(path, record, PRIVATE_FILE);
		},
		writeBlob: async (path, bytes) => {
			if (existsSync(path)) return;
			await ensurePrivateDir(dirname(path));
			await atomicWriteFile(path, bytes, PRIVATE_FILE);
		},
		readText: async (path) => {
			try {
				return await readFile(path, "utf8");
			} catch (error) {
				if (missing(error)) return undefined;
				throw error;
			}
		},
		readBytes: async (path) => {
			try {
				return new Uint8Array(await readFile(path));
			} catch (error) {
				if (missing(error)) return undefined;
				throw error;
			}
		},
		list: async (dir) => {
			try {
				return (await readdir(dir)).filter((name) => name.endsWith(".jsonl"));
			} catch (error) {
				if (missing(error)) return [];
				throw error;
			}
		},
	};
}
