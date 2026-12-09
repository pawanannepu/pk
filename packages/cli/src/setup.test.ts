import { describe, expect, test } from "bun:test";
import { isPkError } from "@pk/env";
import type { KeyLookupResult } from "@pk/provider";
import { modelInfo } from "@pk/provider";
import type { ModelRef, ModelRole, ProviderId, Settings } from "@pk/schema";
import type { CommandContext, PickOption, TuiSession } from "@pk/tui";
import { createKeyCache, type KeyStore } from "./keychain.ts";
import {
	keyMissing,
	SETUP_MODEL,
	setupCommand,
	setupModels,
	setupNotice,
	setupProvider,
	setupProviders,
	startupSetupCommand,
} from "./setup.ts";

const KEY = "sk-test-key-0123456789";

function memoryStore(
	initial: Readonly<Record<ProviderId, string>> = {},
	available = true,
): KeyStore & { readonly saved: Map<ProviderId, string> } {
	const saved = new Map(Object.entries(initial));
	return {
		saved,
		status: () =>
			available
				? { kind: "available", name: "macOS Keychain" }
				: { kind: "unavailable", reason: "no keychain tool" },
		get: (id): KeyLookupResult => {
			const key = saved.get(id);
			return key === undefined ? { kind: "missing" } : { kind: "found", key };
		},
		set: (id, key) => {
			saved.set(id, key);
		},
		remove: (id) => saved.delete(id),
		setSecret: () => {},
	};
}

describe("the stand in model (spec 0042 AC-1)", () => {
	test("every call fails with provider.no_model naming /setup", async () => {
		const provider = setupProvider();
		const stream = provider.stream(
			{ model: SETUP_MODEL, system: "", messages: [], tools: [] },
			{ signal: new AbortController().signal },
		);
		const error = await stream[Symbol.asyncIterator]()
			.next()
			.catch((e: unknown) => e);
		expect(isPkError(error) && error.code).toBe("provider.no_model");
		expect(error instanceof Error && error.message).toContain("/setup");
	});
});

describe("keyMissing (spec 0042 AC-2)", () => {
	const none = () => ({ kind: "missing" }) as const;
	test("an env key or a saved key is enough; keyless and unknown providers need none", () => {
		const env = (name: string) =>
			name === "OPENAI_API_KEY" ? "sk-env" : undefined;
		expect(keyMissing({}, "openai", env, none)).toBe(false);
		expect(keyMissing({}, "anthropic", env, none)).toBe(true);
		expect(
			keyMissing({}, "anthropic", env, () => ({ kind: "found", key: KEY })),
		).toBe(false);
		expect(keyMissing({}, "ollama", env, none)).toBe(false);
		expect(keyMissing({}, "nope", env, none)).toBe(false);
		expect(keyMissing({}, "anthropic", () => "", undefined)).toBe(true);
	});

	test("the screen opens on /setup, or /login for a missing key", () => {
		expect(startupSetupCommand(undefined, SETUP_MODEL)).toBeUndefined();
		expect(startupSetupCommand("model", SETUP_MODEL)).toBe("/setup");
		expect(
			startupSetupCommand("key", { provider: "groq", model: "llama" }),
		).toBe("/login groq");
		expect(setupNotice("model", SETUP_MODEL)).toStartWith("Welcome to pk.");
		expect(setupNotice("key", { provider: "groq", model: "llama" })).toContain(
			"groq/llama needs an API key",
		);
	});
});

describe("setup lists (spec 0042 AC-3)", () => {
	test("providers ready to use come first, each with its key state", () => {
		const options = setupProviders({}, (id) => id === "anthropic");
		expect(options[0]?.label).toBe("anthropic");
		expect(options[0]?.detail).toBe("key set");
		expect(options.find((o) => o.label === "openai")?.detail).toBe(
			"needs a key",
		);
		expect(options.find((o) => o.label === "ollama")?.detail).toBe(
			"no key needed",
		);
	});

	test("models are the live list plus this provider's settings entries", () => {
		const settings: Settings = {
			models: { "openai/my-model": {}, "groq/other": {} },
		};
		const infoFor = (ref: ModelRef) => modelInfo(ref, settings.models);
		expect(
			setupModels(settings, "openai", [], infoFor).map((o) => o.label),
		).toEqual(["openai/my-model"]);
		expect(
			setupModels(
				settings,
				"openai",
				[
					{ ref: { provider: "openai", model: "gpt-live" } },
					{ ref: { provider: "groq", model: "elsewhere" } },
				],
				infoFor,
			).map((o) => o.label),
		).toEqual(["openai/gpt-live", "openai/my-model"]);
	});
});

describe("/setup (spec 0042 AC-3)", () => {
	const run = async (opts: {
		picks: readonly unknown[];
		secret?: string;
		ask?: string;
		store?: ReturnType<typeof memoryStore>;
		args?: string;
		file?: string;
	}) => {
		const notices: string[] = [];
		const titles: string[] = [];
		const switches: [ModelRole, ModelRef][] = [];
		const written: [string, string][] = [];
		const answers = [...opts.picks];
		const store = opts.store ?? memoryStore();
		let main: ModelRef = SETUP_MODEL;
		const session: TuiSession = {
			events: (async function* () {})(),
			submit: () => {},
			respond: () => {},
			interrupt: () => {},
			setMode: () => {},
			mode: "normal",
			setModel: (role, ref) => {
				switches.push([role, ref]);
				if (role === "main") main = ref;
				return true;
			},
			get models() {
				return { main };
			},
		};
		const ctx: CommandContext = {
			print: () => {},
			notice: (level, text) => notices.push(`${level}: ${text}`),
			submit: () => {},
			quit: () => {},
			pick: async <T>(title: string, _choices: readonly PickOption<T>[]) => {
				titles.push(title);
				return answers.shift() as T | undefined;
			},
			secret: async (title) => {
				titles.push(title);
				return opts.secret;
			},
			ask: async (title) => {
				titles.push(title);
				return opts.ask;
			},
			effort: async () => undefined,
			running: () => false,
			session,
			info: {
				version: "0",
				projectRoot: "/p",
				home: "/h",
				model: main,
				mode: "normal",
				skipAllAvailable: false,
			},
		};
		const command = setupCommand({
			settings: {},
			store,
			cache: createKeyCache(store),
			getEnv: () => undefined,
			userSettingsPath: "/h/.config/pk/settings.json",
			files: {
				read: async () => opts.file,
				write: async (path, text) => {
					written.push([path, text]);
				},
			},
			infoFor: (ref) => modelInfo(ref, undefined),
			directory: {
				list: async (provider) => ({
					models:
						provider === "anthropic"
							? [{ ref: { provider, model: "claude-opus-5-5" } }]
							: [],
				}),
			},
		});
		await command.run(opts.args ?? "", ctx);
		return { notices, titles, switches, written, store };
	};

	test("provider, key, model: the key is saved, the model switched and saved for the user", async () => {
		const ref = { provider: "anthropic", model: "claude-opus-5-5" };
		const r = await run({ picks: ["anthropic", ref], secret: ` ${KEY} ` });
		expect(r.titles).toEqual([
			"Set up which provider?",
			"API key for anthropic",
			"Main model for anthropic · 1 available · type to filter",
		]);
		expect(r.store.saved.get("anthropic")).toBe(KEY);
		expect(r.switches).toEqual([["main", ref]]);
		expect(r.written[0]?.[0]).toBe("/h/.config/pk/settings.json");
		expect(JSON.parse(r.written[0]?.[1] ?? "{}")).toEqual({
			model: { main: "anthropic/claude-opus-5-5" },
		});
		expect(r.notices.at(-1)).toContain(
			"All set: the main model is anthropic/claude-opus-5-5",
		);
	});

	test("a saved key is not asked for again; a provider without a catalog asks for the model name", async () => {
		const r = await run({
			picks: [],
			args: "openai",
			ask: "gpt-x",
			store: memoryStore({ openai: KEY }),
		});
		expect(r.titles).toEqual([
			"Model name for openai (like the provider's model ID)",
		]);
		expect(r.switches).toEqual([
			["main", { provider: "openai", model: "gpt-x" }],
		]);
	});

	test("Esc at any step skips with the way back, changing nothing", async () => {
		for (const opts of [
			{ picks: [undefined] },
			{ picks: ["anthropic"], secret: undefined },
			{
				picks: ["anthropic", undefined],
				store: memoryStore({ anthropic: KEY }),
			},
		]) {
			const r = await run(opts);
			expect(r.switches).toEqual([]);
			expect(r.written).toEqual([]);
			expect(r.notices.at(-1)).toBe(
				"info: Setup skipped. Run /setup when you are ready.",
			);
		}
	});

	test("an unavailable keychain says how to set the key instead", async () => {
		const r = await run({
			picks: ["anthropic"],
			store: memoryStore({}, false),
		});
		expect(r.notices.at(-1)).toContain("environment variable");
		expect(r.switches).toEqual([]);
	});
});
