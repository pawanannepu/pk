import type { ModelInfo, Provider } from "@pk/provider";
import { type KeyLookup, ProviderError } from "@pk/provider";
import {
	formatModelRef,
	type ModelRef,
	ModelRefInput,
	NO_MODEL,
	type ProviderId,
	type ProviderSettings,
	type Settings,
} from "@pk/schema";
import type { PickOption, SlashCommand } from "@pk/tui";
import { type KeyCache, KeychainError, type KeyStore } from "./keychain.ts";
import { unavailableText } from "./login.ts";
import {
	type ChoiceFiles,
	modelDetail,
	saveModelChoice,
} from "./model-command.ts";
import type { LiveModel, ModelDirectory } from "./model-directory.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";

/**
 * The stand in main model while none is set (spec 0042 AC-1): bare `pk` opens the screen with it,
 * `/logout` of the main model's provider returns to it, and `/setup` replaces it. Never saved and never
 * sent to a provider; screens show it as `no model`.
 */
export const SETUP_MODEL: ModelRef = NO_MODEL;

/** What a prompt sent before setup is answered with. */
export const SETUP_NEEDED_TEXT =
	"No model is set up yet. Run /setup to pick a provider, add its API key and choose a model.";

/** The stand in provider: every call fails with `provider.no_model` and the way out (spec 0042 AC-1). */
export function setupProvider(): Provider {
	const fail = (): ProviderError =>
		new ProviderError({
			code: "provider.no_model",
			message: SETUP_NEEDED_TEXT,
			providerId: "pk",
		});
	return {
		id: "pk",
		api: "openai_chat",
		stream: () => ({
			[Symbol.asyncIterator]: () => ({
				next: () => Promise.reject(fail()),
			}),
		}),
	};
}

/** A provider's settings entry: the user's `providers.<id>`, else the preset. */
function providerEntry(
	settings: Settings,
	id: ProviderId,
): ProviderSettings | undefined {
	return settings.providers?.[id] ?? BUILTIN_PROVIDERS[id];
}

/**
 * Whether `id` needs a key pk does not have (spec 0042 AC-2): it has a key source, its env variable
 * is unset or empty, and the keychain holds none. Unknown providers and keyless local servers do not.
 */
export function keyMissing(
	settings: Settings,
	id: ProviderId,
	getEnv: (name: string) => string | undefined,
	lookup: KeyLookup | undefined,
): boolean {
	const source = providerEntry(settings, id)?.apiKey;
	if (source === undefined) return false;
	if ("env" in source) {
		const value = getEnv(source.env);
		if (value !== undefined && value !== "") return false;
	}
	return lookup === undefined || lookup(id).kind !== "found";
}

/** What the screen runs first (spec 0042 AC-2): `/setup` with no model, `/login` with no key. Pure. */
export function startupSetupCommand(
	setup: "model" | "key" | undefined,
	model: ModelRef,
): string | undefined {
	switch (setup) {
		case undefined:
			return undefined;
		case "model":
			return "/setup";
		case "key":
			return `/login ${model.provider}`;
		default: {
			const _exhaustive: never = setup;
			return _exhaustive;
		}
	}
}

/** The welcome notice for the first run, or the missing key notice (spec 0042 AC-2). Pure. */
export function setupNotice(setup: "model" | "key", model: ModelRef): string {
	return setup === "model"
		? "Welcome to pk. Let's set up a model: pick a provider, paste its API key, then choose a model. Esc skips; /setup runs it again."
		: `${formatModelRef(model)} needs an API key. Paste it to save it in the keychain, or press Esc and set it in the environment.`;
}

/**
 * The providers `/setup` offers (spec 0042 AC-3): built ins and settings entries, those with a key
 * (or no key needed) first, then by name. Pure.
 */
export function setupProviders(
	settings: Settings,
	hasKey: (id: ProviderId) => boolean,
): readonly PickOption<ProviderId>[] {
	const merged = { ...BUILTIN_PROVIDERS, ...settings.providers };
	return Object.entries(merged)
		.map(([id, entry]) => ({
			id,
			ready: entry.apiKey === undefined || hasKey(id),
			key:
				entry.apiKey === undefined
					? "no key needed"
					: hasKey(id)
						? "key set"
						: "needs a key",
		}))
		.sort((a, b) =>
			a.ready !== b.ready ? (a.ready ? -1 : 1) : a.id.localeCompare(b.id),
		)
		.map((p) => ({ label: p.id, detail: p.key, value: p.id }));
}

/** The models `/setup` lists for a provider: its live list, then settings `models` entries. Pure. */
export function setupModels(
	settings: Settings,
	provider: ProviderId,
	live: readonly LiveModel[],
	infoFor: (ref: ModelRef) => ModelInfo,
): readonly PickOption<ModelRef>[] {
	const fromSettings = Object.keys(settings.models ?? {}).flatMap((key) => {
		const parsed = ModelRefInput.safeParse(key);
		return parsed.success && parsed.data.provider === provider
			? [parsed.data]
			: [];
	});
	const seen = new Set<string>();
	return [
		...live.filter((m) => m.ref.provider === provider).map((m) => m.ref),
		...fromSettings,
	].flatMap((ref) => {
		const label = formatModelRef(ref);
		if (seen.has(label)) return [];
		seen.add(label);
		return [{ label, detail: modelDetail(infoFor(ref)), value: ref }];
	});
}

/** What `/setup` needs from the composition root. */
export interface SetupDeps {
	readonly settings: Settings;
	readonly store: KeyStore;
	readonly cache: KeyCache;
	readonly getEnv: (name: string) => string | undefined;
	/** The user settings file: the choice is saved there so every project starts with it. */
	readonly userSettingsPath: string;
	readonly files: ChoiceFiles;
	readonly infoFor: (ref: ModelRef) => ModelInfo;
	/** The live model directory: the list comes from the provider's API. */
	readonly directory: Pick<ModelDirectory, "list">;
}

const TYPE_MODEL = "Type another model name…";

/**
 * `/setup` (spec 0042 AC-3): pick a provider, paste its key when pk has none, choose a model, then
 * switch to it and save it as the main model in the user settings file.
 */
export function setupCommand(deps: SetupDeps): SlashCommand {
	const hasKey = (id: ProviderId) =>
		!keyMissing(deps.settings, id, deps.getEnv, deps.cache.lookup);
	return {
		name: "setup",
		aliases: ["onboard"],
		description: "set up a provider, its API key and the main model",
		args: "[provider]",
		source: "pk",
		async run(args, ctx) {
			const session = ctx.session;
			if (session.setModel === undefined) {
				ctx.notice("info", "This session cannot switch models.");
				return;
			}
			if (ctx.running()) {
				ctx.notice(
					"info",
					"Wait for the turn to end, or press Esc, then run /setup.",
				);
				return;
			}
			const options = setupProviders(deps.settings, hasKey);
			const provider =
				args !== "" && options.some((o) => o.value === args)
					? args
					: await ctx.pick("Set up which provider?", options);
			if (provider === undefined) return skipped(ctx);

			if (!hasKey(provider)) {
				const status = deps.store.status();
				if (status.kind === "unavailable") {
					ctx.notice("warning", unavailableText(status));
					return;
				}
				const key = (await ctx.secret(`API key for ${provider}`))?.trim();
				if (key === undefined || key === "") return skipped(ctx);
				try {
					deps.store.set(provider, key);
					deps.cache.saved(provider, key);
				} catch (error) {
					ctx.notice(
						"warning",
						error instanceof KeychainError
							? error.message
							: "The key was not saved.",
					);
					return;
				}
				ctx.notice("info", `Saved the ${provider} key in the ${status.name}.`);
			}

			const live = await deps.directory.list(provider);
			if (live.error !== undefined && live.models.length === 0) {
				ctx.notice(
					"warning",
					`Could not list ${provider}'s models (${live.error}). Type the model name instead.`,
				);
			}
			const listed = setupModels(
				deps.settings,
				provider,
				live.models,
				deps.infoFor,
			);
			const picked =
				listed.length === 0
					? TYPE_MODEL
					: await ctx.pick<ModelRef | typeof TYPE_MODEL>(
							`Main model for ${provider} · ${listed.length} available · type to filter`,
							[...listed, { label: TYPE_MODEL, value: TYPE_MODEL }],
						);
			if (picked === undefined) return skipped(ctx);
			let ref: ModelRef;
			if (picked === TYPE_MODEL) {
				const name = (
					await ctx.ask(
						`Model name for ${provider} (like the provider's model ID)`,
					)
				)?.trim();
				if (name === undefined || name === "") return skipped(ctx);
				const parsed = ModelRefInput.safeParse(
					name.startsWith(`${provider}/`) ? name : `${provider}/${name}`,
				);
				if (!parsed.success) {
					ctx.notice(
						"warning",
						`${parsed.error.issues[0]?.message ?? "Not a model name."} Run /setup again.`,
					);
					return;
				}
				ref = parsed.data;
			} else {
				ref = picked;
			}

			const label = formatModelRef(ref);
			let switched: boolean;
			try {
				switched = session.setModel("main", ref);
			} catch (error) {
				ctx.notice(
					"warning",
					error instanceof Error
						? error.message
						: `Could not switch to ${label}.`,
				);
				return;
			}
			if (!switched) {
				ctx.notice("info", "Wait for the turn to end, then run /setup.");
				return;
			}
			let saved: "saved" | "unparsable";
			try {
				saved = await saveModelChoice(
					deps.userSettingsPath,
					"main",
					ref,
					deps.files,
				);
			} catch {
				saved = "unparsable";
			}
			ctx.notice(
				saved === "saved" ? "info" : "warning",
				saved === "saved"
					? `All set: the main model is ${label}, saved in ${deps.userSettingsPath}. Type a prompt to start.`
					: `The main model is ${label} for now, but ${deps.userSettingsPath} could not be read as JSON, so it was not saved.`,
			);
		},
	};
}

const skipped = (ctx: { notice(level: "info", text: string): void }): void =>
	ctx.notice("info", "Setup skipped. Run /setup when you are ready.");
