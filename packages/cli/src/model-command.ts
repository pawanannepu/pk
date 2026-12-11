import { isPkError } from "@pk/env";
import type { ModelInfo } from "@pk/provider";
import {
	formatModelRef,
	isNoModel,
	type ModelRef,
	ModelRefInput,
	ModelRole,
	NO_MODEL_LABEL,
	type ProviderId,
	type Settings,
} from "@pk/schema";
import type { PickOption, SlashCommand } from "@pk/tui";
import type { LiveModel, ModelDirectory } from "./model-directory.ts";

const USAGE =
	"Use /model, /model provider/model, or /model summarize|subagent|review provider/model.";

/** What `/model` was asked to do. */
export type ModelArgs =
	| { readonly kind: "pick" }
	| { readonly kind: "set"; readonly role: ModelRole; readonly ref: ModelRef }
	| { readonly kind: "error"; readonly text: string };

/** Parses `/model` arguments (spec 0020 AC-5). Pure. */
export function parseModelArgs(args: string): ModelArgs {
	const words = args.split(/\s+/).filter((word) => word !== "");
	if (words.length === 0) return { kind: "pick" };
	const [first = "", second] = words;
	if (words.length > 2) return { kind: "error", text: USAGE };
	const roleWord = words.length === 2 ? first : "main";
	const refWord = words.length === 2 ? (second ?? "") : first;
	const role = ModelRole.safeParse(roleWord);
	if (!role.success) {
		return { kind: "error", text: `No model role "${roleWord}". ${USAGE}` };
	}
	const ref = ModelRefInput.safeParse(refWord);
	if (!ref.success) {
		return {
			kind: "error",
			text: `${ref.error.issues[0]?.message ?? "Not a model reference."} ${USAGE}`,
		};
	}
	return { kind: "set", role: role.data, ref: ref.data };
}

const perMillion = (usd: number): string =>
	`$${usd < 1 ? usd.toFixed(2) : String(usd)}`;

/** The pick list detail: context window and prices per million, each or `unknown`. Pure. */
export function modelDetail(info: ModelInfo): string {
	const context = !info.known
		? "context unknown"
		: info.contextWindow >= 1_000_000
			? `${Math.round(info.contextWindow / 100_000) / 10}M`
			: `${Math.round(info.contextWindow / 1000)}k`;
	const prices =
		info.prices === undefined
			? "price unknown"
			: `${perMillion(info.prices.input)} / ${perMillion(info.prices.output)} per M`;
	return `${context} · ${prices}${info.tools ? "" : " · no tools"}`;
}

/**
 * The `/model` pick list (spec 0020 AC-5): the current main model, then every model the usable
 * providers list live, then settings `models` entries, without repeats. Pure.
 */
export function modelOptions(
	current: ModelRef,
	settings: Settings,
	live: readonly LiveModel[],
	infoFor: (ref: ModelRef) => ModelInfo,
): readonly PickOption<ModelRef>[] {
	const fromSettings = Object.keys(settings.models ?? {}).flatMap((key) => {
		const parsed = ModelRefInput.safeParse(key);
		return parsed.success ? [parsed.data] : [];
	});
	const names = new Map(
		live.flatMap((m) =>
			m.name === undefined ? [] : [[formatModelRef(m.ref), m.name] as const],
		),
	);
	const seen = new Set<string>();
	return [current, ...live.map((m) => m.ref), ...fromSettings].flatMap(
		(ref) => {
			const label = formatModelRef(ref);
			if (seen.has(label)) return [];
			seen.add(label);
			const name = names.get(label);
			return [
				{
					label,
					detail: `${modelDetail(infoFor(ref))}${name === undefined ? "" : ` · ${name}`}`,
					value: ref,
				},
			];
		},
	);
}

/** The usable providers' live lists, merged; errors as one line each. */
export async function liveModels(
	providers: readonly ProviderId[],
	directory: Pick<ModelDirectory, "list">,
): Promise<{
	readonly models: readonly LiveModel[];
	readonly errors: readonly string[];
}> {
	const lists = await Promise.all(
		providers.map(async (provider) => ({
			provider,
			result: await directory.list(provider),
		})),
	);
	return {
		models: lists.flatMap((l) => l.result.models),
		errors: lists.flatMap((l) =>
			l.result.error === undefined || l.result.models.length > 0
				? []
				: [`${l.provider}: ${l.result.error}`],
		),
	};
}

/**
 * Sets `model.<role>` in a parsed settings file, keeping every other key (spec 0020 AC-7). A value
 * that is not a JSON object gives `undefined`. Pure.
 */
export function withModelChoice(
	raw: unknown,
	role: ModelRole,
	ref: ModelRef,
): Record<string, unknown> | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return undefined;
	}
	const model = Reflect.get(raw, "model");
	const models =
		typeof model === "object" && model !== null && !Array.isArray(model)
			? model
			: {};
	return { ...raw, model: { ...models, [role]: formatModelRef(ref) } };
}

/** File access for saving a choice. */
export interface ChoiceFiles {
	/** The file's text, or `undefined` when it does not exist. */
	read(path: string): Promise<string | undefined>;
	write(path: string, text: string): Promise<void>;
}

/** Saves a role's model into a settings file: `saved`, or `unparsable` when the file was left alone. */
export async function saveModelChoice(
	path: string,
	role: ModelRole,
	ref: ModelRef,
	files: ChoiceFiles,
): Promise<"saved" | "unparsable"> {
	const text = await files.read(path);
	let raw: unknown = {};
	if (text !== undefined && text.trim() !== "") {
		try {
			raw = JSON.parse(text);
		} catch {
			return "unparsable";
		}
	}
	const next = withModelChoice(raw, role, ref);
	if (next === undefined) return "unparsable";
	await files.write(path, `${JSON.stringify(next, null, "\t")}\n`);
	return "saved";
}

/** What `/model` needs from the composition root. */
export interface ModelCommandDeps {
	readonly settings: Settings;
	/** The file a choice is saved to: `.pk/settings.local.json`, or the user file at home. */
	readonly choiceFile: string;
	/** Shown in the confirmation: `this project` or `you`. */
	readonly savedFor: string;
	readonly files: ChoiceFiles;
	readonly usable: (provider: ProviderId) => boolean;
	/** Every provider pk knows, for the live lists of the usable ones. */
	readonly providers: readonly ProviderId[];
	readonly directory: Pick<ModelDirectory, "list">;
	readonly infoFor: (ref: ModelRef) => ModelInfo;
}

const ROLE_NAMES: Readonly<Record<ModelRole, string>> = {
	main: "Main",
	summarize: "Summarize",
	subagent: "Subagent",
	review: "Auto mode reviewer",
};

/** `/model`: pick or name a model for a role, guard tool calling, switch and save (spec 0020). */
export function modelCommand(deps: ModelCommandDeps): SlashCommand {
	return {
		name: "model",
		description:
			"switch the model, or set the summarize, subagent or review model",
		args: "[role] [provider/model]",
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
					"Wait for the turn to end, or press Esc, then switch.",
				);
				return;
			}
			const parsed = parseModelArgs(args);
			const current = session.models?.main ?? ctx.info.model;
			let role: ModelRole;
			let ref: ModelRef;
			switch (parsed.kind) {
				case "error":
					ctx.notice("warning", parsed.text);
					return;
				case "pick": {
					const usable = deps.providers.filter(deps.usable);
					const live = await liveModels(usable, deps.directory);
					for (const error of live.errors) {
						if (!/connect|fetch failed|ECONNREFUSED/i.test(error)) {
							ctx.notice("warning", `Could not list models of ${error}.`);
						}
					}
					const chosen = await ctx.pick(
						`Main model ${"·"} ${live.models.length} available ${"·"} type to filter`,
						modelOptions(current, deps.settings, live.models, deps.infoFor),
					);
					if (chosen === undefined) return;
					role = "main";
					ref = chosen;
					break;
				}
				case "set":
					role = parsed.role;
					ref = parsed.ref;
					break;
				default: {
					const _exhaustive: never = parsed;
					return _exhaustive;
				}
			}
			const name = formatModelRef(ref);
			if (role === "main" && !deps.infoFor(ref).tools) {
				const go = await ctx.pick(
					`${name} cannot call tools; pk can only chat with it.`,
					[
						{ label: "Switch anyway", value: true },
						{
							label: isNoModel(current)
								? `Keep ${NO_MODEL_LABEL}`
								: `Keep ${formatModelRef(current)}`,
							value: false,
						},
					],
				);
				if (go !== true) return;
			}
			let switched: boolean;
			try {
				switched = session.setModel(role, ref);
			} catch (error) {
				ctx.notice(
					"warning",
					isPkError(error) ? error.message : `Could not switch to ${name}.`,
				);
				return;
			}
			if (!switched) {
				ctx.notice(
					"info",
					"Wait for the turn to end, or press Esc, then switch.",
				);
				return;
			}
			let saved: "saved" | "unparsable";
			try {
				saved = await saveModelChoice(deps.choiceFile, role, ref, deps.files);
			} catch {
				saved = "unparsable";
			}
			if (saved === "saved") {
				ctx.notice(
					"info",
					`${ROLE_NAMES[role]} model is now ${name} (saved for ${deps.savedFor}).`,
				);
			} else {
				ctx.notice(
					"warning",
					`${ROLE_NAMES[role]} model is now ${name}, but it was not saved: ${deps.choiceFile} could not be read as JSON.`,
				);
			}
		},
	};
}
