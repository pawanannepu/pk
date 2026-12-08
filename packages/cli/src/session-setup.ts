import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
	type AgentSession,
	createAgentSession,
	DEFAULT_MAX_TURNS,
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
import { type ModelInfo, modelInfo } from "@pk/provider";
import type { ModelRef, NewId, Settings } from "@pk/schema";
import {
	createBashTool,
	createWebFetchTool,
	createWebSearchTool,
	editFileTool,
	type FileSystem,
	globTool,
	grepTool,
	listDirTool,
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
}

/**
 * The start notices about the main model (spec 0018 AC-7): a warning when it cannot call tools, and
 * an info notice when pk has no facts for it.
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
						text: `pk has no facts for ${name}; using defaults (${Math.round(info.contextWindow / 1000)}k context). Add them under models in your settings.`,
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
	const model = registry.mainModel();
	const provider = registry.providerFor(model);
	const info =
		fakeScript === undefined
			? modelInfo(model, input.settings.models)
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
					model,
					newId,
					now: () => new Date(),
					sha256: sha256Hex,
					files: input.store.files,
					secrets,
					logger: input.logger,
				});
	const session = createAgentSession({
		provider,
		model,
		tools: [
			readFileTool,
			globTool,
			grepTool,
			listDirTool,
			writeFileTool,
			editFileTool,
			bashTool,
			todoWriteTool,
			createWebFetchTool({ fetch: webFetch }),
			createWebSearchTool({
				fetch: webFetch,
				backend: searchBackend(input.settings.web, input.getEnv),
			}),
			...(input.extraTools ?? []),
		],
		fs: nodeFileSystem(),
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
		// spec 0020 AC-1: /model switches through the same registry; roles come from settings.
		resolveModel: (ref) => {
			const next = registry.providerFor(ref);
			return fakeScript === undefined
				? { provider: next, info: modelInfo(ref, input.settings.models) }
				: { provider: next };
		},
		roles: {
			...(input.settings.model?.summarize === undefined
				? {}
				: { summarize: input.settings.model.summarize }),
			...(input.settings.model?.subagent === undefined
				? {}
				: { subagent: input.settings.model.subagent }),
		},
		...(input.context === undefined ? {} : { context: input.context.context }),
		...(input.promptVersion === undefined
			? {}
			: { promptVersion: input.promptVersion }),
	});
	return {
		session,
		model,
		newId,
		...(info === undefined ? {} : { info }),
		...(writer === undefined ? {} : { writer }),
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
			return "env" in source ? input.getEnv(source.env) !== undefined : true;
		},
		infoFor: (ref) => modelInfo(ref, input.settings.models),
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
