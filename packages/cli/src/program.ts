import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { open, readdir, readFile, rm, stat, unlink } from "node:fs/promises";
import { homedir, release } from "node:os";
import { join } from "node:path";
import { type AgentSession, localDate } from "@pk/agent";
import {
	atomicWriteFile,
	createLogger,
	findProjectRoot,
	isPkError,
	type LoadedSettings,
	type Logger,
	loadSettings,
	paths,
	projectKey,
	readSettingsFile,
	redact,
	silentLogger,
} from "@pk/env";
import {
	HEADLESS_EXIT,
	headlessJson,
	headlessText,
	runHeadless,
} from "@pk/headless";
import type { McpServers } from "@pk/mcp";
import { resolveStartMode } from "@pk/permissions";
import { resolveApiKey } from "@pk/provider";
import {
	EFFORT_LEVELS,
	EffortLevel,
	type Hooks,
	ModelRefInput,
	type Settings,
} from "@pk/schema";
import type { TuiEnv, TuiHandle, TuiUiSettings } from "@pk/tui";
import { Command, CommanderError, Option } from "commander";
import { keyEnvNames, scrubEnv } from "./command-env.ts";
import { initCommand } from "./commands.ts";
import { costCommand } from "./cost.ts";
import { loadCustomCommands, nodeReadCommandDir } from "./custom-commands.ts";
import { effortCommand } from "./effort-command.ts";
import { UsageError } from "./errors.ts";
import { EXIT } from "./exit-codes.ts";
import { printPlan } from "./headless-run.ts";
import { createHistory } from "./history.ts";
import {
	fileHookTrust,
	type HookSetup,
	nodeRunHook,
	setupHooks,
} from "./hooks.ts";
import {
	clipboardImageReader,
	imageCommand,
	nodeReadImageFile,
	pasteCommand,
} from "./image-command.ts";
import { createKeyCache, createKeyStore } from "./keychain.ts";
import { loginCommands, runLogin, runLogout } from "./login.ts";
import { mcpCommand, setupMcp } from "./mcp-setup.ts";
import { createMemoryStore } from "./memory-store.ts";
import { modelCommand } from "./model-command.ts";
import { createModelDirectory } from "./model-directory.ts";
import {
	cleanupNativeHome,
	ensureNativeHome,
	isNativeLoadFailure,
	nativeLoadFailureMessage,
	realNativeHomeDeps,
	recheckNativeHome,
} from "./native-home.ts";
import { SUBSCRIPTION_PROVIDERS } from "./oauth.ts";
import { fetchPostForm, openBrowser, signInWithBrowser } from "./oauth-flow.ts";
import { unsupportedPlatformMessage } from "./platform-check.ts";
import { createProcessGuard } from "./process-guard.ts";
import { gatherContext, type RunGit } from "./project-context.ts";
import { promptVersionFrom } from "./prompt-version.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";
import { PK_RELEASE_REPO } from "./release.ts";
import { type ResetInput, resetCommand, runReset } from "./reset.ts";
import { realRestartDeps, restartPk } from "./restart.ts";
import type { SandboxProbe } from "./sandbox-setup.ts";
import { readLine, readSecret, runTool } from "./secret-input.ts";
import {
	closeWithin,
	modelCommandDeps,
	nodeSessionFiles,
	prepareSession,
} from "./session-setup.ts";
import {
	listSessions,
	resumeCommand,
	resumeSession,
	type SessionFiles,
	type SessionSummary,
} from "./session-store.ts";
import { setupCommand, setupNotice, startupSetupCommand } from "./setup.ts";
import { interactiveRefusal } from "./terminal-check.ts";
import { type RunCommand, readTmuxPassthrough } from "./tmux-check.ts";
import { createChats, createWorkspace } from "./tui-ports.ts";
import {
	runUpdate,
	startupUpdateNotice,
	updateCheckEnabled,
} from "./update.ts";
import { pkVersion } from "./version.ts";

export interface Io {
	readonly stdin: { isTTY?: boolean };
	readonly stdout: { isTTY?: boolean; write(text: string): unknown };
	readonly stderr: { write(text: string): unknown };
	/** The process environment, passed in so tests never read the real one. */
	readonly env: Readonly<Record<string, string | undefined>>;
	/** The whole of stdin, for `pk -p -` (spec 0025 AC-4). Defaults to reading `process.stdin`. */
	readonly readStdin?: () => Promise<string>;
}

/** The real machine facts for the command sandbox (spec 0031). */
const sandboxProbe = (
	env: Readonly<Record<string, string | undefined>>,
): SandboxProbe => ({
	platform: process.platform,
	env,
	home: homedir(),
	exists: existsSync,
	realpath: (path) => {
		try {
			return realpathSync(path);
		} catch {
			return undefined;
		}
	},
});

const realIo = (): Io => ({
	stdin: process.stdin,
	stdout: process.stdout,
	stderr: process.stderr,
	env: process.env,
});

/**
 * Runs pk with `argv` (as in `process.argv`) and resolves with the exit code.
 * This is the composition root: every package is wired together here and nowhere else.
 */
export async function main(
	argv: readonly string[],
	io: Io = realIo(),
): Promise<number> {
	const unsupported = unsupportedPlatformMessage();
	if (unsupported) {
		io.stderr.write(`pk: ${unsupported}\n`);
		return EXIT.failure;
	}

	let exitCode: number = EXIT.success;
	let logger: Logger | undefined;
	const getLogger = (debug: boolean): Logger => {
		logger ??= createLogger({
			dir: join(paths().state, "logs"),
			level: debug ? "debug" : "info",
			mirrorToStderr: debug,
		});
		return logger;
	};

	const log = (): Logger =>
		getLogger(program.opts<{ debug?: boolean }>().debug === true);

	/**
	 * Runs one full screen: the native library home (which may replace the process), the process guard,
	 * the lazy `@pk/tui` import, and the close. Resolves with the screen's result, or `undefined` when it
	 * failed (exitCode is set) or a signal stopped it (the guard sets the exit code).
	 */
	const runScreen = async <T>(
		label: string,
		start: (
			tui: typeof import("@pk/tui"),
			hooks: { onQuit: () => void; onSuspend: () => void },
			log: Logger,
		) => Promise<TuiHandle<T>>,
	): Promise<{ result: T; nativeDir: string | null } | undefined> => {
		// Before the logger, the guard, or any use of stdin and stdout: this may replace the process.
		const native = ensureNativeHome(nativeDeps());
		if (native.kind === "failed" || native.kind === "exec") {
			io.stderr.write(
				`pk: ${native.kind === "failed" ? native.message : "could not restart itself to load its UI"}\n`,
			);
			exitCode = EXIT.failure;
			return undefined;
		}
		const logger = log();
		const guard = createProcessGuard({ logger });
		try {
			logger.info(`${label} start`);
			if (native.kind === "ready") {
				const changed = recheckNativeHome(nativeDeps(), native);
				if (changed) {
					io.stderr.write(`pk: ${changed}\n`);
					exitCode = EXIT.failure;
					return undefined;
				}
			}
			const hooks = {
				onQuit: () => void guard.shutdown(EXIT.sigint),
				onSuspend: () => process.kill(process.pid, "SIGTSTP"),
			};
			// Lazy: only interactive paths load OpenTUI's native library.
			const starting = import("@pk/tui").then((tui) =>
				start(tui, hooks, logger),
			);
			guard.attach(starting);
			let screen: TuiHandle<T>;
			try {
				screen = await starting;
			} catch (error) {
				guard.detach();
				if (native.kind === "ready" && isNativeLoadFailure(error)) {
					io.stderr.write(`pk: ${nativeLoadFailureMessage(native.dir)}\n`);
					exitCode = EXIT.failure;
					return undefined;
				}
				if (isPkError(error)) {
					io.stderr.write(`pk: ${error.message}\n`);
					exitCode = error.code === "cli.usage" ? EXIT.usage : EXIT.failure;
					return undefined;
				}
				throw error;
			}
			if (native.kind === "ready") cleanupOldNativeLibraries(native, logger);
			const result = await screen.closed;
			guard.detach();
			if (guard.shuttingDown) return undefined;
			logger.info(`${label} done`);
			return { result, nativeDir: native.kind === "ready" ? native.dir : null };
		} finally {
			guard.dispose();
		}
	};

	/** `pk -p` (spec 0025): one prompt, no screen, text or JSON on stdout. Returns the exit code. */
	const printMode = async (flags: RootFlags): Promise<number> => {
		const logger = log();
		try {
			const plan = printPlan(flags);
			const prompt = plan.prompt ?? (await (io.readStdin ?? readAllStdin)());
			if (prompt.trim() === "") {
				throw new UsageError('The prompt is empty. Use pk -p "<prompt>".');
			}
			const home = homedir();
			const projectRoot = realpathSync(
				findProjectRoot(process.cwd(), home, existsSync),
			);
			const cwd = realpathSync(process.cwd());
			const { settings, projectHooks } = await loadSettingsWithHooks(
				projectRoot,
				home,
				flags.projectSettings === false,
				logger,
				plan.settingsFlags,
			);
			// spec 0034: headless runs only trusted project hooks; hook warnings go to the log.
			const hookSetup = await sessionHooks({
				settings,
				projectHooks,
				projectRoot,
				env: io.env,
				logger,
				warn: (text) => logger.warn("hook warning", { text }),
			});
			// spec 0035: MCP servers' tools; start failures go to stderr.
			const mcp = await mcpFor(settings, projectRoot, io.env, logger);
			for (const text of mcp?.warnings ?? []) io.stderr.write(`pk: ${text}\n`);
			// spec 0043 AC-5: headless starts in Manual unless a flag or setting says otherwise.
			const startMode = resolveStartMode({
				flagMode: startFlagMode(flags.mode),
				skipFlag: flags.dangerouslySkipPermissions === true,
				settingsMode: settings.permissions?.mode,
				defaultMode: "normal",
			});
			const context = await gatherContext({
				configDir: paths().config,
				projectRoot,
				cwd,
				today: localDate(
					Date.now(),
					Intl.DateTimeFormat().resolvedOptions().timeZone,
				),
				platform: process.platform,
				release: release(),
				shell: io.env.SHELL,
				read: readIfExists,
				git: gitRunner(projectRoot, io.env),
				logger,
			});
			const keys = createKeyCache(createKeyStore(process.platform, runTool));
			const sessionsDir = join(
				paths().state,
				"sessions",
				projectKey(projectRoot),
			);
			const sessionFiles = nodeSessionFiles();
			const prepared = await prepareSession({
				store: {
					sessionsDir,
					costsDir: join(paths().state, "costs"),
					cwd,
					pkVersion: pkVersion(),
					files: sessionFiles,
				},
				keys,
				sandbox: sandboxProbe(io.env),
				promptVersion: promptVersionFrom(io.env.PK_PROMPT_VERSION),
				context,
				...(hookSetup.port === undefined
					? {}
					: { hooks: { port: hookSetup.port, notices: hookSetup.notices } }),
				extraTools: mcp?.tools ?? [],
				settings,
				projectRoot,
				getEnv: (name) => io.env[name],
				processEnv: io.env,
				userSettingsPath: userSettingsPath(),
				logger,
				startMode,
				...effortInput(flags),
			});
			for (const text of await hookSetup.sessionStart()) {
				logger.warn("hook warning", { text });
			}
			const live = prepared.session;
			const writer = prepared.writer;
			const target = await startupResume(flags, sessionsDir, sessionFiles);
			if (target !== undefined && writer !== undefined) {
				const notices = await resumeSession(target, {
					session: live,
					writer,
					files: sessionFiles,
					newId: prepared.newId,
					keepModel: flags.model !== undefined,
				});
				for (const notice of notices) io.stderr.write(`pk: ${notice.text}\n`);
			}
			const result = await runHeadless({
				session: live,
				prompt,
				model: prepared.model,
				...(writer === undefined ? {} : { sessionId: writer.sessionId }),
				now: Date.now,
				...(plan.timeoutMs === undefined ? {} : { timeoutMs: plan.timeoutMs }),
				setTimer: (ms, fire) => {
					const handle = setTimeout(fire, ms);
					return () => clearTimeout(handle);
				},
			});
			await closeWithin(live);
			await mcp?.close();
			await writer?.flush();
			const secrets = [...keys.keys()];
			io.stdout.write(
				plan.format === "json"
					? headlessJson(result, secrets)
					: headlessText(result, secrets),
			);
			if (plan.format === "text" && result.error !== undefined) {
				io.stderr.write(`pk: ${redact(result.error.message, { secrets })}\n`);
			}
			return HEADLESS_EXIT[result.status];
		} catch (error) {
			if (isPkError(error)) {
				io.stderr.write(`pk: ${redact(error.message)}\n`);
				return error.code === "cli.usage" ? EXIT.usage : EXIT.failure;
			}
			throw error;
		}
	};

	const program = new Command("pk")
		.description("An open source terminal AI coding agent.")
		.version(pkVersion(), "-v, --version", "print the pk version")
		.option("--debug", "write debug logs and mirror them to stderr")
		// Read by settings loading (spec 0002): skips .pk/settings.json and .pk/settings.local.json.
		.option(
			"--no-project-settings",
			"ignore this project's .pk/settings.json and .pk/settings.local.json",
		)
		// spec 0006 AC-7: read only by the bare pk action; the hidden subcommands refuse them.
		.addOption(
			new Option("--mode <mode>", "start in this permission mode").choices(
				START_MODES,
			),
		)
		.option(
			"--dangerously-skip-permissions",
			"skip every permission prompt; only for sandboxes",
		)
		// spec 0020 AC-8: the main model for this run, over settings, never saved.
		.option("--model <provider/model>", "use this main model for this run")
		// spec 0045 AC-13: the main model's effort for this run, never saved.
		.option(
			"--effort <level>",
			`how hard the main model thinks this run: ${EFFORT_LEVELS.join(", ")}`,
		)
		// spec 0023 AC-7: continue the newest session, or resume one by id or from a list.
		.option("-c, --continue", "continue the newest session of this project")
		.option("--resume [id]", "resume a session by id, or pick one from a list")
		// spec 0025 AC-4: headless mode.
		.option(
			"-p, --print [prompt]",
			"run one prompt without the screen and print the answer (- or nothing reads stdin)",
		)
		.option("--output-format <format>", "headless output: text or json")
		.option("--max-turns <n>", "model calls allowed for the prompt")
		.option(
			"--allow <rule>",
			"also allow this permission rule, like bash(npm test) (repeatable)",
			(value: string, previous: readonly string[] = []) => [...previous, value],
		)
		.option("--timeout <seconds>", "stop a headless run after this long")
		.exitOverride()
		.configureOutput({
			writeOut: (text) => io.stdout.write(text),
			writeErr: (text) => io.stderr.write(text),
		})
		.action(async () => {
			const flags = program.opts<RootFlags>();
			// spec 0006 AC-7: the flag clash is checked first, so it reports the same with or without a terminal.
			if (
				flags.mode !== undefined &&
				flags.dangerouslySkipPermissions === true
			) {
				io.stderr.write(
					"pk: --mode and --dangerously-skip-permissions cannot be used together.\n",
				);
				exitCode = EXIT.usage;
				return;
			}
			if (flags.continue === true && flags.resume !== undefined) {
				io.stderr.write(
					"pk: --continue and --resume cannot be used together.\n",
				);
				exitCode = EXIT.usage;
				return;
			}
			const flagModel =
				flags.model === undefined
					? undefined
					: ModelRefInput.safeParse(flags.model);
			if (flagModel !== undefined && !flagModel.success) {
				io.stderr.write(
					`pk: --model: ${flagModel.error.issues[0]?.message ?? "not a model reference"}\n`,
				);
				exitCode = EXIT.usage;
				return;
			}
			if (flags.effort !== undefined && flagEffort(flags) === undefined) {
				io.stderr.write(
					`pk: --effort must be one of ${EFFORT_LEVELS.join(", ")}.\n`,
				);
				exitCode = EXIT.usage;
				return;
			}
			// spec 0025: headless mode needs no terminal and never loads @pk/tui.
			if (flags.print !== undefined) {
				exitCode = await printMode(flags);
				return;
			}
			// spec 0005 AC-16, step 1: before the native library exec and before @pk/tui is imported.
			if (refuseWithoutTerminal(io)) {
				exitCode = EXIT.usage;
				return;
			}
			let session: AgentSession | undefined;
			let mcp: McpServers | undefined;
			// Set by /reset once you confirm: what to remove after the screen has closed.
			let reset:
				| {
						readonly targets: ResetTargets;
						readonly flush: () => Promise<void>;
				  }
				| undefined;
			const ran = await runScreen("tui", async (tui, hooks, log) => {
				const home = homedir();
				const projectRoot = realpathSync(
					findProjectRoot(process.cwd(), home, existsSync),
				);
				// Steps 2 to 6 run before the screen opens; a ProviderError prints `pk: <message>`, exit 1.
				const { settings, projectHooks } = await loadSettingsWithHooks(
					projectRoot,
					home,
					flags.projectSettings === false,
					log,
					flags.model === undefined ? {} : { model: { main: flags.model } },
				);
				// spec 0034: turnEnd warnings reach the screen once the session exists.
				let hookWarn = (text: string): void => {
					log.warn("hook warning", { text });
				};
				const hookSetup = await sessionHooks({
					settings,
					projectHooks,
					projectRoot,
					env: io.env,
					logger: log,
					warn: (text) => hookWarn(text),
				});
				// spec 0035: MCP servers connect before the screen opens.
				mcp = await mcpFor(settings, projectRoot, io.env, log);
				// spec 0043 AC-5: the full screen starts in Auto unless a flag or setting says otherwise.
				const startMode = resolveStartMode({
					flagMode: startFlagMode(flags.mode),
					skipFlag: flags.dangerouslySkipPermissions === true,
					settingsMode: settings.permissions?.mode,
					defaultMode: "auto",
				});
				// spec 0015: instruction files and the environment snapshot, gathered once.
				const cwd = realpathSync(process.cwd());
				const context = await gatherContext({
					configDir: paths().config,
					projectRoot,
					cwd,
					today: localDate(
						Date.now(),
						Intl.DateTimeFormat().resolvedOptions().timeZone,
					),
					platform: process.platform,
					release: release(),
					shell: io.env.SHELL,
					read: readIfExists,
					git: gitRunner(projectRoot, io.env),
					logger: log,
				});
				const keyStore = createKeyStore(process.platform, runTool);
				const keys = createKeyCache(keyStore);
				// The live model directory: real model lists and prices from each provider's API.
				const allProviders = { ...BUILTIN_PROVIDERS, ...settings.providers };
				const keyFor = (provider: string): string | undefined => {
					const source = allProviders[provider]?.apiKey;
					if (source === undefined) return undefined;
					try {
						return resolveApiKey(
							source,
							(name) => io.env[name],
							provider,
							keys.lookup,
						);
					} catch {
						return undefined;
					}
				};
				const directory = createModelDirectory({
					settings,
					providers: allProviders,
					keyFor,
					fetch: (url, init) => fetch(url, init),
					cacheDir: join(paths().cache, "models"),
					read: readIfExists,
					write: (path, text) => atomicWriteFile(path, text),
					now: Date.now,
				});
				// Long term memory: notes for this project and for every project of yours.
				const memoryStore = createMemoryStore({
					projectDir: join(paths().state, "memory", projectKey(projectRoot)),
					userDir: join(paths().config, "memory"),
					files: {
						list: (dir) => readdir(dir).catch(() => []),
						read: readIfExists,
						write: (path, text) => atomicWriteFile(path, text),
						remove: (path) =>
							unlink(path).then(
								() => true,
								() => false,
							),
					},
					now: () => new Date(),
				});
				const memoryNotes = await memoryStore.list().catch(() => []);
				await directory.warm(
					Object.keys(allProviders).filter((id) =>
						allProviders[id]?.apiKey === undefined
							? id === settings.model?.main?.provider
							: keyFor(id) !== undefined,
					),
				);
				// spec 0023 AC-3, AC-9: sessions and cost records are saved as they happen.
				const sessionsDir = join(
					paths().state,
					"sessions",
					projectKey(projectRoot),
				);
				const costsDir = join(paths().state, "costs");
				const sessionFiles = nodeSessionFiles();
				const prepared = await prepareSession({
					store: {
						sessionsDir,
						costsDir,
						cwd,
						pkVersion: pkVersion(),
						files: sessionFiles,
					},
					keys,
					sandbox: sandboxProbe(io.env),
					promptVersion: promptVersionFrom(io.env.PK_PROMPT_VERSION),
					context,
					...(hookSetup.port === undefined
						? {}
						: { hooks: { port: hookSetup.port, notices: hookSetup.notices } }),
					extraTools: mcp?.tools ?? [],
					settings,
					projectRoot,
					getEnv: (name) => io.env[name],
					processEnv: io.env,
					userSettingsPath: userSettingsPath(),
					logger: log,
					startMode,
					allowSetup: true,
					...effortInput(flags),
					infoFor: (ref) => directory.infoFor(ref),
					memory: { store: memoryStore, notes: memoryNotes },
				});
				const live = prepared.session;
				// spec 0042 AC-2: first run (or a missing key) greets and opens setup on the screen.
				if (prepared.setup !== undefined) {
					live.notify(
						"info",
						setupNotice(prepared.setup, prepared.waiting ?? prepared.model),
					);
				}
				session = live;
				hookWarn = (text) => live.notify("warning", text);
				// spec 0039 AC-1: the update notice comes from the cache; the refresh runs behind.
				if (
					updateCheckEnabled({
						setting: settings.update?.check,
						env: io.env,
						repo: PK_RELEASE_REPO,
					})
				) {
					void startupUpdateNotice({
						cachePath: join(paths().state, "update-check.json"),
						read: readIfExists,
						write: (path, text) => atomicWriteFile(path, text),
						fetch: (url, init) => fetch(url, init),
						now: Date.now,
						current: pkVersion(),
						repo: PK_RELEASE_REPO,
						execPath: process.execPath,
					}).then(
						(text) => {
							if (text !== undefined) live.notify("info", text);
						},
						() => undefined,
					);
				}
				for (const text of mcp?.warnings ?? []) live.notify("warning", text);
				void hookSetup.sessionStart().then(
					(warnings) => {
						for (const text of warnings) live.notify("warning", text);
					},
					() => undefined,
				);
				const writer = prepared.writer;
				// spec 0023 AC-7: --continue and --resume <id> restore before the screen opens.
				const resumeTarget = await startupResume(
					flags,
					sessionsDir,
					sessionFiles,
				);
				const resumeNotices =
					resumeTarget === undefined || writer === undefined
						? []
						: await resumeSession(resumeTarget, {
								session: live,
								writer,
								files: sessionFiles,
								newId: prepared.newId,
								keepModel: flags.model !== undefined,
							});
				for (const notice of resumeNotices) {
					live.notify(notice.level, notice.text);
				}
				if (flags.continue === true && resumeTarget === undefined) {
					live.notify("info", "No saved session for this project.");
				}
				// spec 0033: custom slash commands from the user and project folders.
				const custom = await loadCustomCommands({
					userDir: join(paths().config, "commands"),
					projectDir: join(projectRoot, ".pk", "commands"),
					read: nodeReadCommandDir(
						(path) => readdir(path, { withFileTypes: true }),
						(path) => readFile(path, "utf8"),
						async (path) => (await stat(path)).size,
					),
				});
				for (const warning of custom.warnings) live.notify("warning", warning);
				// spec 0014 AC-2, AC-3: this project's prompt history, kept in <state>/history.jsonl.
				const history = await createHistory({
					path: join(paths().state, "history.jsonl"),
					projectRoot,
					read: readIfExists,
					now: () => new Date(),
					logger: log,
				});
				const targets = resetTargets(settings, projectRoot, home, io.env);
				let closeScreen = (): void => {};
				const screen = await tui.startTui({
					history,
					workspace: createWorkspace({
						root: projectRoot,
						readdir: (path) => readdir(path, { withFileTypes: true }),
						readHead: async (path, max) => {
							const handle = await open(path, "r");
							try {
								const buffer = new Uint8Array(max);
								const { bytesRead } = await handle.read(buffer, 0, max, 0);
								return buffer.subarray(0, bytesRead);
							} finally {
								await handle.close();
							}
						},
					}),
					...(writer === undefined
						? {}
						: {
								chats: createChats({
									dir: sessionsDir,
									files: sessionFiles,
									writer,
									newId: prepared.newId,
									session: live,
									notify: (notice) => live.notify(notice.level, notice.text),
								}),
							}),
					priceOf: (ref) => directory.infoFor(ref).prices,
					commands: [
						initCommand(() => existsSync(join(projectRoot, "PK.md"))),
						...loginCommands({
							settings,
							store: keyStore,
							cache: keys,
							getEnv: (name) => io.env[name],
							subscriptions: SUBSCRIPTION_PROVIDERS.map((p) => p.id),
							...(prepared.waiting === undefined
								? {}
								: { waiting: prepared.waiting }),
						}),
						costCommand({
							dir: costsDir,
							project: projectRoot,
							read: readIfExists,
							now: Date.now,
						}),
						...(writer === undefined
							? []
							: [
									resumeCommand({
										dir: sessionsDir,
										files: sessionFiles,
										writer,
										newId: prepared.newId,
										session: live,
									}),
								]),
						// spec 0020 and spec 0045: /model and /effort save to the same file.
						...((deps) => [modelCommand(deps), effortCommand(deps)])(
							modelCommandDeps({
								settings,
								projectRoot,
								home,
								userSettingsPath: userSettingsPath(),
								getEnv: (name) => io.env[name],
								read: readIfExists,
								keys: keys.lookup,
								directory,
							}),
						),
						setupCommand({
							settings,
							store: keyStore,
							cache: keys,
							getEnv: (name) => io.env[name],
							userSettingsPath: userSettingsPath(),
							files: {
								read: readIfExists,
								write: (path, text) => atomicWriteFile(path, text),
							},
							infoFor: (ref) => directory.infoFor(ref),
							directory,
						}),
						resetCommand({
							...targets,
							start: () => {
								reset = {
									targets,
									flush: async () => writer?.flush(),
								};
								closeScreen();
							},
						}),
						hookSetup.command,
						mcpCommand(mcp),
						imageCommand({
							session: live,
							cwd,
							home,
							read: nodeReadImageFile,
						}),
						pasteCommand({
							session: live,
							read: clipboardImageReader(process.platform, io.env),
						}),
						...custom.commands,
					],
					session: live,
					...startCommandOption(
						flags.resume === true
							? "/resume"
							: startupSetupCommand(
									prepared.setup,
									prepared.waiting ?? prepared.model,
								),
					),
					info: {
						version: pkVersion(),
						projectRoot,
						home,
						model: prepared.model,
						// Only a real window: the stand in default is never shown as the model's.
						...(prepared.info?.known === true
							? { contextWindow: prepared.info.contextWindow }
							: {}),
						mode: startMode.mode,
						skipAllAvailable: startMode.skipAllAvailable,
					},
					ui: uiSettings(settings),
					env: terminalEnv(io.env),
					...tmuxPassthroughOption(io.env.TMUX),
					// spec 0013 AC-3: tree-sitter keeps its files in pk's cache, never OpenTUI's home folder.
					highlight: { dataPath: join(paths().cache, "tree-sitter") },
					clock: tui.systemClock(),
					logger: log,
					onQuit: () =>
						void closeWithin(live)
							.then(() => mcp?.close())
							.then(hooks.onQuit),
					onSuspend: hooks.onSuspend,
				});
				closeScreen = () => void screen.destroy();
				return screen;
			});
			// The screen closed without a signal (/reset): close the session and exit 0.
			if (session !== undefined) await closeWithin(session);
			await mcp?.close();
			if (ran) log().info("tui done", { reason: ran.result.reason });
			if (ran === undefined || reset === undefined) return;
			// Nothing may write (or log) from here on: it would bring a removed folder back.
			await reset.flush();
			exitCode = await runReset({
				...reset.targets,
				yes: true,
				interactive: false,
				io: {
					out: (text) => io.stdout.write(text),
					err: (text) => io.stderr.write(text),
					ask: async () => undefined,
				},
			});
			// After a failure pk stops here, so its messages stay on the terminal.
			if (exitCode === EXIT.success && !restartPk(realRestartDeps())) {
				io.stdout.write("Run pk to start again.\n");
			}
		});

	program
		.command("__tui-smoke", { hidden: true })
		.description(
			"render the OpenTUI smoke screen, survive one resize, then exit (stack proof, spec 0001)",
		)
		.addOption(
			new Option("--duration <ms>", "how long the screen stays up")
				.default("1500")
				.argParser(parseDuration),
		)
		.action(async (options: { duration: number }) => {
			if (refuseModeFlags(io, program.opts<RootFlags>(), "__tui-smoke")) {
				exitCode = EXIT.usage;
				return;
			}
			if (!io.stdout.isTTY) {
				io.stderr.write(
					"pk: __tui-smoke needs a terminal (stdout is not a TTY).\n",
				);
				exitCode = EXIT.failure;
				return;
			}
			const ran = await runScreen("tui smoke", (tui, hooks) =>
				tui.startSmokeScreen({
					version: pkVersion(),
					durationMs: options.duration,
					onInterrupt: hooks.onQuit,
					onSuspend: hooks.onSuspend,
				}),
			);
			if (!ran) return;
			const { result, nativeDir } = ran;
			const env = (name: string) => JSON.stringify(process.env[name] ?? null);
			io.stdout.write(
				`pk tui smoke ok: resizes=${result.resizes} size=${result.width}x${result.height}` +
					` pid=${process.pid} native=${JSON.stringify(nativeDir)}` +
					` BUN_TMPDIR=${env("BUN_TMPDIR")} PK_NATIVE_DIR=${env("PK_NATIVE_DIR")}` +
					` PK_USER_BUN_TMPDIR=${env("PK_USER_BUN_TMPDIR")}\n`,
			);
		});

	program
		.command("__tui-demo", { hidden: true })
		.description(
			"play the scripted demo through the real full screen UI (spec 0003)",
		)
		.addOption(
			new Option("--speed <n>", "divide every scripted delay by n")
				.default("1")
				.argParser(parseSpeed),
		)
		.addOption(
			new Option(
				"--exit-after <ms>",
				"close the screen after this long, with exit code 0",
			).argParser(parseDuration),
		)
		.action(async (options: { speed: number; exitAfter?: number }) => {
			if (refuseModeFlags(io, program.opts<RootFlags>(), "__tui-demo")) {
				exitCode = EXIT.usage;
				return;
			}
			// Before the native library exec and before @pk/tui is imported (AC-20).
			if (refuseWithoutTerminal(io)) {
				exitCode = EXIT.usage;
				return;
			}
			const flags = program.opts<{ projectSettings?: boolean }>();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const ran = await runScreen("tui demo", async (tui, hooks, log) => {
				const home = homedir();
				const projectRoot = findProjectRoot(process.cwd(), home, existsSync);
				const settings = await loadScreenSettings(
					projectRoot,
					home,
					flags.projectSettings === false,
					log,
				);
				const clock = tui.systemClock();
				const handle = await tui.startTui({
					session: tui.createScriptedSession(tui.DEMO_SCRIPT, {
						clock,
						speed: options.speed,
					}),
					info: {
						version: pkVersion(),
						projectRoot,
						home,
						model: { provider: "demo", model: "scripted" },
						mode: "normal",
						skipAllAvailable: false,
						contextWindow: 200_000,
					},
					ui: uiSettings(settings),
					env: terminalEnv(io.env),
					...tmuxPassthroughOption(io.env.TMUX),
					clock,
					logger: log,
					onQuit: hooks.onQuit,
					onSuspend: hooks.onSuspend,
				});
				if (options.exitAfter !== undefined) {
					timer = setTimeout(() => void handle.destroy(), options.exitAfter);
				}
				return handle;
			});
			clearTimeout(timer);
			if (ran) log().info("tui demo done", { reason: ran.result.reason });
		});

	// spec 0017 AC-4: pk login / pk logout save or remove a provider's key in the OS keychain.
	program
		.command("login [provider]")
		.description("save a provider's API key in the OS keychain")
		.action(async (provider: string | undefined) => {
			const settings = await loadScreenSettings(
				realpathSync(findProjectRoot(process.cwd(), homedir(), existsSync)),
				homedir(),
				true,
				silentLogger,
			);
			exitCode = await runLogin({
				provider,
				settings,
				store: createKeyStore(process.platform, runTool),
				io: {
					out: (text) => io.stdout.write(text),
					err: (text) => io.stderr.write(text),
					readSecret: (prompt) =>
						readSecret(prompt, (text) => io.stderr.write(text)),
				},
				// spec 0029 AC-7: empty until a provider's terms allow subscription sign in.
				subscription: {
					providers: SUBSCRIPTION_PROVIDERS,
					signIn: (provider) =>
						signInWithBrowser(
							provider,
							{
								postForm: fetchPostForm,
								openBrowser: (url) => openBrowser(process.platform, url),
								print: (text) => io.stderr.write(text),
								now: () => Date.now(),
							},
							new AbortController().signal,
						),
				},
			});
		});
	program
		.command("logout [provider]")
		.description("remove a provider's saved API key")
		.action(async (provider: string | undefined) => {
			const settings = await loadScreenSettings(
				realpathSync(findProjectRoot(process.cwd(), homedir(), existsSync)),
				homedir(),
				true,
				silentLogger,
			);
			exitCode = runLogout({
				provider,
				settings,
				store: createKeyStore(process.platform, runTool),
				io: {
					out: (text) => io.stdout.write(text),
					err: (text) => io.stderr.write(text),
				},
				subscriptions: SUBSCRIPTION_PROVIDERS,
			});
		});
	program
		.command("reset")
		.description(
			"remove pk's saved keys, settings, chats and caches for a fresh start",
		)
		.option("-y, --yes", "remove without asking")
		.action(async (options: { yes?: boolean }) => {
			const home = homedir();
			const projectRoot = realpathSync(
				findProjectRoot(process.cwd(), home, existsSync),
			);
			const settings = await loadScreenSettings(
				projectRoot,
				home,
				true,
				silentLogger,
			);
			exitCode = await runReset({
				...resetTargets(settings, projectRoot, home, io.env),
				yes: options.yes === true,
				interactive: process.stdin.isTTY === true,
				io: {
					out: (text) => io.stdout.write(text),
					err: (text) => io.stderr.write(text),
					ask: (prompt) => readLine(prompt, (text) => io.stderr.write(text)),
				},
			});
		});
	program
		.command("update")
		.description("install the latest pk release")
		.option("--check", "only report whether a newer release exists")
		.action(async (options: { check?: boolean }) => {
			try {
				await runUpdate(
					{
						repo: PK_RELEASE_REPO,
						current: pkVersion(),
						execPath: process.execPath,
						platform: process.platform,
						arch: process.arch,
						fetch: (url, init) => fetch(url, init),
						out: (line) => io.stdout.write(`${line}\n`),
					},
					options.check === true,
				);
				exitCode = EXIT.success;
			} catch (error) {
				io.stderr.write(
					`pk: ${redact(error instanceof Error ? error.message : String(error))}\n`,
				);
				exitCode = EXIT.failure;
			}
		});

	try {
		await program.parseAsync([...argv]);
		return exitCode;
	} catch (error) {
		if (error instanceof CommanderError) {
			// --help and --version surface here with exitCode 0; anything else is a usage error.
			return error.exitCode === 0 ? EXIT.success : EXIT.usage;
		}
		throw error;
	}
}

/**
 * The modes `--mode` accepts (spec 0043 AC-5): every mode but `skip_all`, which only its own flag
 * turns on. `manual` is the screen's name for `normal`.
 */
const START_MODES = [
	"manual",
	"normal",
	"accept_edits",
	"plan",
	"auto",
] as const;

/** The start mode a `--mode` value names: `manual` is `normal`. Pure. */
function startFlagMode(
	mode: (typeof START_MODES)[number] | undefined,
): "normal" | "accept_edits" | "plan" | "auto" | undefined {
	return mode === "manual" ? "normal" : mode;
}

/** The `--effort` flag as a level, or `undefined` when absent or not a level (spec 0045 AC-13). */
function flagEffort(flags: RootFlags): EffortLevel | undefined {
	if (flags.effort === undefined) return undefined;
	const parsed = EffortLevel.safeParse(flags.effort);
	return parsed.success ? parsed.data : undefined;
}

/** The session setup field for `--effort`. */
function effortInput(flags: RootFlags): { readonly effort?: EffortLevel } {
	const effort = flagEffort(flags);
	return effort === undefined ? {} : { effort };
}

/** The root command's flags. */
interface RootFlags {
	readonly projectSettings?: boolean;
	readonly mode?: (typeof START_MODES)[number];
	readonly dangerouslySkipPermissions?: boolean;
	readonly model?: string;
	readonly effort?: string;
	readonly print?: boolean | string;
	readonly outputFormat?: string;
	readonly maxTurns?: string;
	readonly allow?: readonly string[];
	readonly timeout?: string;
	readonly continue?: boolean;
	/** `true` for a bare `--resume`, or the id given. */
	readonly resume?: boolean | string;
}

/** The hidden subcommands neither accept nor read the mode flags (spec 0006 AC-7): a usage error. */
function refuseModeFlags(io: Io, flags: RootFlags, command: string): boolean {
	if (flags.mode === undefined && flags.dangerouslySkipPermissions !== true) {
		return false;
	}
	io.stderr.write(
		`pk: --mode and --dangerously-skip-permissions do not apply to ${command}.\n`,
	);
	return true;
}

/** Writes the AC-20 refusal to stderr and returns true when the full screen UI cannot start here. */
function refuseWithoutTerminal(io: Io): boolean {
	const refusal = interactiveRefusal({
		stdinIsTTY: io.stdin.isTTY === true,
		stdoutIsTTY: io.stdout.isTTY === true,
		term: io.env.TERM,
	});
	if (refusal === undefined) return false;
	io.stderr.write(refusal);
	return true;
}

/** The user settings file, named in setup error messages. */
function userSettingsPath(): string {
	return join(paths().config, "settings.json");
}

/** What `pk reset` and `/reset` remove, and how, without the question. */
type ResetTargets = Omit<ResetInput, "yes" | "interactive" | "io">;

/** The real reset targets: the keychain, pk's data folders and the project's local settings. */
function resetTargets(
	settings: Settings,
	projectRoot: string,
	home: string,
	env: Io["env"],
): ResetTargets {
	const dirs = paths();
	return {
		settings,
		store: createKeyStore(process.platform, runTool),
		dirs: [dirs.config, dirs.state, dirs.cache],
		...(projectRoot === home
			? {}
			: { projectLocal: join(projectRoot, ".pk", "settings.local.json") }),
		home,
		subscriptions: SUBSCRIPTION_PROVIDERS.map((p) => p.id),
		getEnv: (name) => env[name],
		exists: existsSync,
		remove: (path) => rm(path, { recursive: true, force: true }),
	};
}

/** Loads merged settings for a screen and logs their warnings. */
async function loadScreenSettings(
	projectRoot: string,
	home: string,
	skipProject: boolean,
	log: Logger,
	flags: unknown = {},
): Promise<Settings> {
	return (
		await loadSettingsWithHooks(projectRoot, home, skipProject, log, flags)
	).settings;
}

/** Settings plus the project hooks the loader keeps apart until trusted (spec 0034 AC-2). */
async function loadSettingsWithHooks(
	projectRoot: string,
	home: string,
	skipProject: boolean,
	log: Logger,
	flags: unknown = {},
): Promise<Pick<LoadedSettings, "settings" | "projectHooks">> {
	const loaded = await loadSettings({
		userFile: userSettingsPath(),
		projectRoot,
		home,
		flags,
		skipProject,
		readFile: readSettingsFile,
	});
	for (const warning of loaded.warnings) {
		log.warn("settings warning", {
			code: warning.code,
			message: warning.message,
		});
	}
	return {
		settings: loaded.settings,
		...(loaded.projectHooks === undefined
			? {}
			: { projectHooks: loaded.projectHooks }),
	};
}

/** MCP servers from settings (spec 0035), with the scrubbed environment. */
function mcpFor(
	settings: Settings,
	projectRoot: string,
	env: Readonly<Record<string, string | undefined>>,
	logger: Logger,
): Promise<McpServers | undefined> {
	return setupMcp({
		settings,
		projectRoot,
		env: scrubEnv(env, keyEnvNames(settings, BUILTIN_PROVIDERS)),
		reserved: [],
		fetch: (url, init) => fetch(url, init),
		logger,
		pkVersion: pkVersion(),
	});
}

/** The hooks for one session (spec 0034): user hooks, plus project hooks once trusted. */
function sessionHooks(input: {
	readonly settings: Settings;
	readonly projectHooks: Hooks | undefined;
	readonly projectRoot: string;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly logger: Logger;
	readonly warn: (text: string) => void;
}): Promise<HookSetup> {
	return setupHooks({
		user: input.settings.hooks,
		project: input.projectHooks,
		projectRoot: input.projectRoot,
		env: scrubEnv(input.env, keyEnvNames(input.settings, BUILTIN_PROVIDERS)),
		trust: fileHookTrust({
			path: join(paths().state, "hook-trust.json"),
			read: readIfExists,
			write: (path, text) => atomicWriteFile(path, text),
		}),
		run: nodeRunHook,
		logger: input.logger,
		warn: input.warn,
	});
}

/** The user only `ui` settings, with defaults applied. */
function uiSettings(settings: Settings): TuiUiSettings {
	return {
		background: settings.ui?.background ?? "pk",
		ascii: settings.ui?.ascii ?? false,
	};
}

/** Built on demand, never at module load: module level code in cli stays free of side effects. */
const nativeDeps = realNativeHomeDeps;

/** Best effort: a failure is only a logged warning. */
function cleanupOldNativeLibraries(
	native: { root: string; dir: string },
	log: Logger,
): void {
	const deps = nativeDeps();
	const { failed } = cleanupNativeHome(deps.fs, native, deps.euid);
	if (failed.length > 0) {
		log.warn("could not remove old native library folders", { failed });
	}
}

/** Runs a short command with stdin and stderr kept off the terminal; `undefined` on any failure. */
const runQuiet: RunCommand = (command, args) => {
	const out = spawnSync(command, [...args], {
		encoding: "utf8",
		timeout: 500,
		stdio: ["ignore", "pipe", "ignore"],
	});
	return out.status === 0 ? out.stdout : undefined;
};

/** The tmux `allow-passthrough` reader for `TuiOptions`, so the screen knows when tmux would drop a copy (AC-18). */
function tmuxPassthroughOption(tmux: string | undefined): {
	tmuxPassthrough?: () => "on" | "off" | undefined;
} {
	if ((tmux ?? "") === "") return {};
	return { tmuxPassthrough: () => readTmuxPassthrough(tmux, runQuiet) };
}

/** The environment variables the screen reads, picked from the process environment. */
function terminalEnv(env: Io["env"]): TuiEnv {
	const pick = (name: keyof TuiEnv) =>
		env[name] === undefined ? {} : { [name]: env[name] };
	return {
		...pick("NO_COLOR"),
		...pick("COLORTERM"),
		...pick("TERM"),
		...pick("LANG"),
		...pick("LC_ALL"),
		...pick("LC_CTYPE"),
		...pick("TMUX"),
		...pick("TERM_PROGRAM"),
	};
}

function parseSpeed(value: string): number {
	const speed = Number(value);
	if (!Number.isFinite(speed) || speed <= 0) {
		throw new CommanderError(
			EXIT.usage,
			"pk.usage",
			`--speed must be a number above 0, got "${value}"`,
		);
	}
	return speed;
}

function parseDuration(value: string): number {
	const ms = Number(value);
	if (!Number.isInteger(ms) || ms < 0) {
		throw new CommanderError(
			EXIT.usage,
			"pk.usage",
			`--duration must be a whole number of milliseconds, got "${value}"`,
		);
	}
	return ms;
}

/** A file's text, or `undefined` when it does not exist. */
async function readIfExists(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (
			typeof error === "object" &&
			error !== null &&
			Reflect.get(error, "code") === "ENOENT"
		)
			return undefined;
		throw error;
	}
}

/** Runs git in the project with a 2 second limit and no prompts or lock files (spec 0015 AC-3). */
function gitRunner(
	cwd: string,
	env: Readonly<Record<string, string | undefined>>,
): RunGit {
	return (args) => {
		const result = spawnSync("git", [...args], {
			cwd,
			encoding: "utf8",
			timeout: 2000,
			env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
			stdio: ["ignore", "pipe", "ignore"],
		});
		return result.status === 0 ? result.stdout : undefined;
	};
}

/**
 * The session `--continue` or `--resume <id>` names (spec 0023 AC-7): the newest one, the one whose id
 * starts with `id`, or `undefined` (none saved, or a bare `--resume`). An unknown or ambiguous id
 * throws a `UsageError`.
 */
async function startupResume(
	flags: RootFlags,
	dir: string,
	files: SessionFiles,
): Promise<SessionSummary | undefined> {
	if (flags.continue !== true && typeof flags.resume !== "string") {
		return undefined;
	}
	const sessions = await listSessions(dir, files);
	if (flags.continue === true) return sessions[0];
	const id = String(flags.resume);
	const matches = sessions.filter((s) => s.id.startsWith(id));
	if (matches.length === 1) return matches[0];
	throw new UsageError(
		matches.length === 0
			? `No saved session ${id} in this project. Run pk --resume to pick one.`
			: `${matches.length} sessions start with ${id}; give more of the id.`,
	);
}

/** Reads all of `process.stdin` as text. */
async function readAllStdin(): Promise<string> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(
			typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk,
		);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** `startCommand` for the screen, left out when there is none. Pure. */
function startCommandOption(command: string | undefined): {
	readonly startCommand?: string;
} {
	return command === undefined ? {} : { startCommand: command };
}
