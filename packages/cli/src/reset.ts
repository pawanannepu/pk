import { isAbsolute, normalize, sep } from "node:path";
import type { ProviderId, Settings } from "@pk/schema";
import type { SlashCommand } from "@pk/tui";
import { keyEnvNames } from "./command-env.ts";
import type { KeyStore } from "./keychain.ts";
import { type LoginExit, loginProviders, unavailableText } from "./login.ts";
import { tokenAccount } from "./oauth.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";

/** What `pk reset` reads, removes and prints through. All I/O is passed in. */
export interface ResetInput {
	readonly settings: Settings;
	readonly store: KeyStore;
	/** pk's data folders: `paths()` config, state and cache (the same folder on macOS). */
	readonly dirs: readonly string[];
	/** This project's `.pk/settings.local.json`, where `/model` saves a choice; absent at home. */
	readonly projectLocal?: string;
	readonly home: string;
	/** `--yes`: remove without asking. */
	readonly yes: boolean;
	/** Whether stdin is a terminal, so pk can ask. */
	readonly interactive: boolean;
	/** Providers that sign in with a subscription (spec 0029), whose tokens are removed too. */
	readonly subscriptions?: readonly ProviderId[];
	readonly getEnv: (name: string) => string | undefined;
	readonly exists: (path: string) => boolean;
	/** Removes a file or a whole folder. */
	readonly remove: (path: string) => Promise<void>;
	readonly io: {
		readonly out: (text: string) => void;
		readonly err: (text: string) => void;
		/** Reads one line from the terminal; `undefined` on cancel. */
		readonly ask: (prompt: string) => Promise<string | undefined>;
	};
}

/** `path` with the home folder shown as `~`. Pure. */
export function tildePath(path: string, home: string): string {
	return path === home || path.startsWith(`${home}${sep}`)
		? `~${path.slice(home.length)}`
		: path;
}

/**
 * Whether a whole folder may be removed by `pk reset`: an absolute path that is not the file system
 * root, not the home folder and not a folder that holds it, so a `PK_HOME` or XDG variable that
 * points somewhere broad can never take the home folder with it. Pure.
 */
export function isRemovableDataDir(dir: string, home: string): boolean {
	if (!isAbsolute(dir)) return false;
	const d = normalize(dir).replace(/[/\\]+$/, "");
	const h = normalize(home).replace(/[/\\]+$/, "");
	if (d === "" || d === h) return false;
	return !h.startsWith(`${d}${sep}`);
}

/** What a reset would remove, worked out before anything is asked or touched. */
export interface ResetPlan {
	/** Why nothing may be removed: a data folder is the home folder or holds it. */
	readonly refusal?: string;
	/** pk's data folders that exist. */
	readonly folders: readonly string[];
	/** The project's local settings file, when it exists. */
	readonly local?: string;
	/** One line per thing removed, for the question. */
	readonly lines: readonly string[];
}

/** Works out the plan `pk reset` and `/reset` show and carry out. Removes nothing. */
export function resetPlan(
	input: Pick<ResetInput, "dirs" | "home" | "projectLocal" | "exists">,
): ResetPlan {
	const { home } = input;
	const dirs = [...new Set(input.dirs.map((d) => normalize(d)))];
	const unsafe = dirs.filter((d) => !isRemovableDataDir(d, home));
	if (unsafe.length > 0) {
		return {
			refusal: `will not remove ${unsafe.map((d) => tildePath(d, home)).join(", ")}: it is your home folder or holds it. Check PK_HOME and the XDG_* variables.`,
			folders: [],
			lines: [],
		};
	}
	const folders = dirs.filter((d) => input.exists(d));
	const local =
		input.projectLocal !== undefined && input.exists(input.projectLocal)
			? input.projectLocal
			: undefined;
	return {
		folders,
		...(local === undefined ? {} : { local }),
		lines: [
			"every API key and sign in pk saved in your keychain",
			...folders.map(
				(d) =>
					`${tildePath(d, home)} (settings, chats, history, costs, memory notes, your own commands, logs and caches)`,
			),
			...(local === undefined
				? []
				: [`${tildePath(local, home)} (this project's model choice)`]),
		],
	};
}

/** The line naming keys set in the environment, which a reset cannot remove, or `undefined`. */
export function envKeysText(
	input: Pick<ResetInput, "settings" | "getEnv">,
): string | undefined {
	const names = keyEnvNames(input.settings, BUILTIN_PROVIDERS).filter(
		(name) => (input.getEnv(name) ?? "") !== "",
	);
	return names.length === 0
		? undefined
		: `Still set in your environment, so pk keeps using them: ${names.join(", ")}. Remove them from your shell profile to forget them too.`;
}

/** What `/reset` needs from the composition root. */
export interface ResetCommandDeps
	extends Pick<
		ResetInput,
		"settings" | "dirs" | "home" | "projectLocal" | "exists" | "getEnv"
	> {
	/** Closes the screen; `cli` then runs the reset and starts pk again. */
	readonly start: () => void;
}

/**
 * `/reset` (spec 0017 AC-4): shows what `pk reset` removes and asks for `yes`. It removes nothing
 * itself: the settings, keys and session live in this process, so the screen closes first and a new
 * pk starts after the removal.
 */
export function resetCommand(deps: ResetCommandDeps): SlashCommand {
	return {
		name: "reset",
		description:
			"erase pk's keys, settings, chats and costs, and start like a new install",
		source: "pk",
		async run(_args, ctx) {
			const busy = (): boolean => {
				if (!ctx.running()) return false;
				ctx.notice(
					"warning",
					"Wait for the current turn to finish, or press Esc, before /reset.",
				);
				return true;
			};
			if (busy()) return;
			const plan = resetPlan(deps);
			if (plan.refusal !== undefined) {
				ctx.notice("warning", `pk ${plan.refusal}`);
				return;
			}
			const env = envKeysText(deps);
			ctx.print("RESET REMOVES", [
				...plan.lines,
				...(env === undefined ? [] : ["", env]),
				"",
				"This cannot be undone. Your project's own files are not touched.",
			]);
			const answer = await ctx.ask("Type yes to erase it all and restart pk");
			if (answer?.trim().toLowerCase() !== "yes") {
				ctx.notice("info", "Nothing was removed.");
				return;
			}
			if (busy()) return;
			deps.start();
		},
	};
}

/**
 * `pk reset`: removes every API key and sign in pk saved in the OS keychain, pk's settings, chats,
 * history, costs, logs and caches, and this project's `.pk/settings.local.json`, so the next `pk`
 * starts like a fresh install. Asks first unless `yes`. Exits 0 when done, 1 when cancelled or
 * something could not be removed, 2 when it cannot ask (no terminal and no `--yes`).
 */
export async function runReset(input: ResetInput): Promise<LoginExit> {
	const { io, home } = input;
	const plan = resetPlan(input);
	if (plan.refusal !== undefined) {
		io.err(`pk: ${plan.refusal}\n`);
		return 1;
	}
	const { folders, local } = plan;
	io.out(
		["pk reset removes:", ...plan.lines.map((l) => `  - ${l}`), ""].join("\n"),
	);
	if (!input.yes) {
		if (!input.interactive) {
			io.err(
				"pk: pk reset asks before removing anything. Run it in a terminal, or add --yes.\n",
			);
			return 2;
		}
		const answer = await io.ask("Type yes to continue: ");
		if (answer?.trim().toLowerCase() !== "yes") {
			io.out("Nothing was removed.\n");
			return 1;
		}
	}

	let failed = false;
	const status = input.store.status();
	if (status.kind === "unavailable") {
		io.err(`pk: ${unavailableText(status)} No keys were removed.\n`);
		failed = true;
	} else {
		const providers = [
			...new Set([
				...loginProviders(input.settings),
				...(input.subscriptions ?? []),
			]),
		].sort();
		const removed = providers.filter((id) => {
			const key = input.store.remove(id);
			const tokens = input.store.remove(tokenAccount(id));
			return key || tokens;
		});
		io.out(
			removed.length === 0
				? "No saved keys.\n"
				: `Removed the saved ${removed.length === 1 ? "key" : "keys"} for ${removed.join(", ")}.\n`,
		);
	}

	for (const path of [...folders, ...(local === undefined ? [] : [local])]) {
		try {
			await input.remove(path);
			io.out(`Removed ${tildePath(path, home)}.\n`);
		} catch (error) {
			io.err(
				`pk: could not remove ${tildePath(path, home)}: ${error instanceof Error ? error.message : String(error)}\n`,
			);
			failed = true;
		}
	}

	// Keys in the environment are outside pk's reach: say which ones pk would still use.
	const envKeys = envKeysText(input);
	if (envKeys !== undefined) io.out(`${envKeys}\n`);
	io.out(
		failed
			? "pk reset did not finish; see the messages above.\n"
			: "Done. The next pk starts like a fresh install. To remove pk itself too, run brew uninstall pk (Homebrew) or delete the pk binary (install script).\n",
	);
	return failed ? 1 : 0;
}
