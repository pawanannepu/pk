import {
	formatModelRef,
	isNoModel,
	type ModelRef,
	NO_MODEL,
	type ProviderId,
	type Settings,
	type StoredTokens,
} from "@pk/schema";
import type { SlashCommand } from "@pk/tui";
import {
	type KeyCache,
	KeychainError,
	type KeyStore,
	type StoreStatus,
} from "./keychain.ts";
import {
	encodeTokens,
	SignInError,
	type SubscriptionProvider,
	tokenAccount,
} from "./oauth.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";

/** The providers a key can be saved for: built ins and settings entries with a key source. Pure. */
export function loginProviders(settings: Settings): readonly ProviderId[] {
	const merged = { ...BUILTIN_PROVIDERS, ...settings.providers };
	return Object.entries(merged)
		.flatMap(([id, entry]) => (entry.apiKey === undefined ? [] : [id]))
		.sort();
}

/** The message for an unavailable store, with the way around it (spec 0017 AC-2). Pure. */
export function unavailableText(
	status: StoreStatus & { kind: "unavailable" },
): string {
	return `The keychain is not available: ${status.reason}. Set the provider's key in an environment variable instead (for example OPENAI_API_KEY).`;
}

/** What `pk login` and `pk logout` print to and read from. */
export interface LoginIo {
	readonly out: (text: string) => void;
	readonly err: (text: string) => void;
	/** Reads the key without echo on a terminal, or all of stdin when piped; `undefined` on cancel. */
	readonly readSecret: (prompt: string) => Promise<string | undefined>;
}

/** The outcome of a login or logout run: an exit code from the table (0, 1 or 2). */
export type LoginExit = 0 | 1 | 2;

/** Subscription sign in for `pk login` (spec 0029 AC-7): the allowed providers and the browser flow. */
export interface SubscriptionLogin {
	readonly providers: readonly SubscriptionProvider[];
	readonly signIn: (provider: SubscriptionProvider) => Promise<StoredTokens>;
}

/** `pk login <provider>` (spec 0017 AC-4; spec 0029 AC-7 for subscription providers). */
export async function runLogin(input: {
	readonly provider: string | undefined;
	readonly settings: Settings;
	readonly store: KeyStore;
	readonly io: LoginIo;
	readonly subscription?: SubscriptionLogin;
}): Promise<LoginExit> {
	const { io, store } = input;
	const subscriptions = input.subscription?.providers ?? [];
	const known = [
		...new Set([
			...loginProviders(input.settings),
			...subscriptions.map((p) => p.id),
		]),
	].sort();
	if (input.provider === undefined || !known.includes(input.provider)) {
		io.err(
			`${input.provider === undefined ? "Name a provider" : `Unknown provider ${input.provider}`}: pk login <provider>. Known: ${known.join(", ")}.\n`,
		);
		return 2;
	}
	const status = store.status();
	if (status.kind === "unavailable") {
		io.err(`pk: ${unavailableText(status)}\n`);
		return 1;
	}
	const subscription = subscriptions.find((p) => p.id === input.provider);
	if (subscription !== undefined && input.subscription !== undefined) {
		try {
			const tokens = await input.subscription.signIn(subscription);
			store.setSecret(tokenAccount(subscription.id), encodeTokens(tokens));
		} catch (error) {
			io.err(
				`pk: ${error instanceof SignInError || error instanceof KeychainError ? error.message : String(error)}\n`,
			);
			return 1;
		}
		io.out(
			`Signed in to ${subscription.label}; the tokens are in the ${status.name}.\n`,
		);
		return 0;
	}
	const key = (await io.readSecret(`API key for ${input.provider}: `))?.trim();
	if (key === undefined || key === "") {
		io.err("pk: no key given; nothing saved.\n");
		return 1;
	}
	try {
		store.set(input.provider, key);
	} catch (error) {
		io.err(
			`pk: ${error instanceof KeychainError ? error.message : String(error)}\n`,
		);
		return 1;
	}
	io.out(`Saved the ${input.provider} key in the ${status.name}.\n`);
	return 0;
}

/** `pk logout <provider>` (spec 0017 AC-4). */
export function runLogout(input: {
	readonly provider: string | undefined;
	readonly settings: Settings;
	readonly store: KeyStore;
	readonly io: Pick<LoginIo, "out" | "err">;
	readonly subscriptions?: readonly SubscriptionProvider[];
}): LoginExit {
	const { io, store } = input;
	const known = [
		...new Set([
			...loginProviders(input.settings),
			...(input.subscriptions ?? []).map((p) => p.id),
		]),
	].sort();
	if (input.provider === undefined || !known.includes(input.provider)) {
		io.err(
			`${input.provider === undefined ? "Name a provider" : `Unknown provider ${input.provider}`}: pk logout <provider>. Known: ${known.join(", ")}.\n`,
		);
		return 2;
	}
	const status = store.status();
	if (status.kind === "unavailable") {
		io.err(`pk: ${unavailableText(status)}\n`);
		return 1;
	}
	const removedKey = store.remove(input.provider);
	const removedTokens = store.remove(tokenAccount(input.provider));
	io.out(
		removedKey || removedTokens
			? `Removed the ${input.provider} ${removedTokens && !removedKey ? "sign in" : "key"}.\n`
			: `No saved key for ${input.provider}.\n`,
	);
	return 0;
}

/** `/login` and `/logout` for the screen (spec 0017 AC-5). */
export function loginCommands(input: {
	readonly settings: Settings;
	readonly store: KeyStore;
	readonly cache: KeyCache;
	/** Reads an environment variable, to tell whether a provider still has a key after `/logout`. */
	readonly getEnv?: (name: string) => string | undefined;
	/** Providers that sign in with a subscription (spec 0029), so `/logout` can sign them out. */
	readonly subscriptions?: readonly ProviderId[];
	/** The saved main model whose key was missing at start; `/login` for its provider brings it back. */
	readonly waiting?: ModelRef;
}): readonly SlashCommand[] {
	const { store, cache } = input;
	// The main model left for want of a key, until `/login` for its provider brings it back.
	let waiting = input.waiting;
	const providers = loginProviders(input.settings);
	const getEnv = input.getEnv ?? (() => undefined);
	const signedIn = (id: ProviderId): boolean =>
		store.get(id).kind === "found" ||
		store.get(tokenAccount(id)).kind === "found";
	return [
		{
			name: "login",
			description: "save a provider's API key in the keychain",
			args: "[provider]",
			source: "pk",
			async run(args, ctx) {
				const status = store.status();
				if (status.kind === "unavailable") {
					ctx.notice("warning", unavailableText(status));
					return;
				}
				const chosen =
					args !== "" && providers.includes(args)
						? args
						: await ctx.pick(
								"Log in to which provider?",
								providers.map((id) => ({ label: id, value: id })),
							);
				if (chosen === undefined) return;
				const key = (await ctx.secret(`API key for ${chosen}`))?.trim();
				if (key === undefined || key === "") return;
				try {
					store.set(chosen, key);
					cache.saved(chosen, key);
					ctx.notice("info", `Saved the ${chosen} key in the ${status.name}.`);
					const main = ctx.session.models?.main ?? ctx.info.model;
					if (
						waiting !== undefined &&
						waiting.provider === chosen &&
						isNoModel(main) &&
						ctx.session.setModel?.("main", waiting) === true
					) {
						ctx.notice(
							"info",
							`Main model is ${formatModelRef(waiting)} again.`,
						);
						waiting = undefined;
					}
				} catch (error) {
					ctx.notice(
						"warning",
						error instanceof KeychainError
							? error.message
							: "The key was not saved.",
					);
				}
			},
		},
		{
			name: "logout",
			description: "remove a provider's saved API key",
			args: "[provider]",
			source: "pk",
			async run(args, ctx) {
				const status = store.status();
				if (status.kind === "unavailable") {
					ctx.notice("warning", unavailableText(status));
					return;
				}
				// A provider counts when it has a saved key or subscription sign in tokens.
				const withKeys = [
					...new Set([...providers, ...(input.subscriptions ?? [])]),
				]
					.filter(signedIn)
					.sort();
				if (withKeys.length === 0) {
					ctx.notice("info", "No saved keys or sign ins.");
					return;
				}
				const chosen =
					args !== "" && withKeys.includes(args)
						? args
						: await ctx.pick(
								"Remove the key of which provider?",
								withKeys.map((id) => ({ label: id, value: id })),
							);
				if (chosen === undefined) return;
				// Everything pk saved for the provider goes: the key and any sign in tokens.
				const removedKey = store.remove(chosen);
				const removedTokens = store.remove(tokenAccount(chosen));
				cache.removed(chosen);
				ctx.notice(
					"info",
					`Removed the ${chosen} ${removedTokens && !removedKey ? "sign in" : "key"}.`,
				);
				// The main model cannot run without a key: leave it, unless the environment still has one.
				const main = ctx.session.models?.main ?? ctx.info.model;
				if (
					main.provider === chosen &&
					!envKeySet(input.settings, chosen, getEnv) &&
					ctx.session.setModel?.("main", NO_MODEL) === true
				) {
					waiting = main;
					ctx.notice(
						"info",
						`${formatModelRef(main)} has no key now, so no model is set. Run /setup or /login ${chosen} to continue.`,
					);
				}
			},
		},
	];
}

/** True when `id` reads its key from an environment variable that is set, so it keeps a key. Pure. */
export function envKeySet(
	settings: Settings,
	id: ProviderId,
	getEnv: (name: string) => string | undefined,
): boolean {
	const source = (settings.providers?.[id] ?? BUILTIN_PROVIDERS[id])?.apiKey;
	if (source === undefined || !("env" in source)) return false;
	const value = getEnv(source.env);
	return value !== undefined && value !== "";
}
