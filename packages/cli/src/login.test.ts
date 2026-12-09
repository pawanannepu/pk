import { describe, expect, test } from "bun:test";
import type { KeyLookupResult } from "@pk/provider";
import {
	type ModelRef,
	type ModelRole,
	NO_MODEL,
	type ProviderId,
	type Settings,
} from "@pk/schema";
import type { CommandContext, PickOption, TuiSession } from "@pk/tui";
import { createKeyCache, type KeyStore } from "./keychain.ts";
import { envKeySet, loginCommands } from "./login.ts";
import { tokenAccount } from "./oauth.ts";

const KEY = "sk-test-key-0123456789";
const OPUS: ModelRef = { provider: "anthropic", model: "claude-opus-5-5" };

/** An in memory keychain: keys and secrets share one map, as the OS store does. */
function memoryStore(initial: Readonly<Record<string, string>> = {}) {
	const saved = new Map(Object.entries(initial));
	const store: KeyStore = {
		status: () => ({ kind: "available", name: "macOS Keychain" }),
		get: (id): KeyLookupResult => {
			const key = saved.get(id);
			return key === undefined ? { kind: "missing" } : { kind: "found", key };
		},
		set: (id, key) => {
			saved.set(id, key);
		},
		remove: (id) => saved.delete(id),
		setSecret: (account, value) => {
			saved.set(account, value);
		},
	};
	return { store, saved };
}

/** Runs `/logout` against a fake session whose main model starts at `main`. */
async function logout(opts: {
	readonly command?: "login" | "logout";
	readonly secret?: string;
	readonly waiting?: ModelRef;
	readonly saved: Readonly<Record<string, string>>;
	readonly main?: ModelRef;
	readonly args?: string;
	readonly picks?: readonly unknown[];
	readonly env?: Readonly<Record<string, string>>;
	readonly settings?: Settings;
	readonly subscriptions?: readonly ProviderId[];
}) {
	const { store, saved } = memoryStore(opts.saved);
	const cache = createKeyCache(store);
	const notices: string[] = [];
	const pickTitles: string[] = [];
	const offered: unknown[][] = [];
	const answers = [...(opts.picks ?? [])];
	let main: ModelRef = opts.main ?? OPUS;
	const switches: [ModelRole, ModelRef][] = [];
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
		pick: async <T>(title: string, choices: readonly PickOption<T>[]) => {
			pickTitles.push(title);
			offered.push(choices.map((c) => c.value));
			return answers.shift() as T | undefined;
		},
		secret: async () => opts.secret,
		ask: async () => undefined,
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
	const command = loginCommands({
		settings: opts.settings ?? {},
		store,
		cache,
		getEnv: (name) => opts.env?.[name],
		...(opts.subscriptions === undefined
			? {}
			: { subscriptions: opts.subscriptions }),
		...(opts.waiting === undefined ? {} : { waiting: opts.waiting }),
	}).find((c) => c.name === (opts.command ?? "logout"));
	if (command === undefined) throw new TypeError("no such command");
	await command.run(opts.args ?? "", ctx);
	return {
		saved,
		cache,
		notices,
		pickTitles,
		offered,
		switches,
		main: () => main,
	};
}

describe("/logout on the screen (spec 0017 AC-5)", () => {
	test("removes the key and any sign in tokens of the provider", async () => {
		const r = await logout({
			saved: { anthropic: KEY, [tokenAccount("anthropic")]: "tok" },
			main: { provider: "openai", model: "gpt-5" },
			args: "anthropic",
		});
		expect(r.saved.size).toBe(0);
		expect(r.cache.lookup("anthropic").kind).toBe("missing");
		expect(r.notices).toEqual(["info: Removed the anthropic key."]);
	});

	test("a provider signed in with only tokens is offered and signed out", async () => {
		const r = await logout({
			saved: { [tokenAccount("acme")]: "tok" },
			main: { provider: "openai", model: "gpt-5" },
			subscriptions: ["acme"],
			picks: ["acme"],
		});
		expect(r.offered).toEqual([["acme"]]);
		expect(r.saved.size).toBe(0);
		expect(r.notices).toEqual(["info: Removed the acme sign in."]);
	});

	test("with nothing saved it says so", async () => {
		const r = await logout({ saved: {} });
		expect(r.notices).toEqual(["info: No saved keys or sign ins."]);
	});

	test("logging out of the main model's provider leaves no model set", async () => {
		const r = await logout({ saved: { anthropic: KEY }, args: "anthropic" });
		expect(r.switches).toEqual([["main", NO_MODEL]]);
		expect(r.main()).toEqual(NO_MODEL);
		expect(r.notices).toEqual([
			"info: Removed the anthropic key.",
			"info: anthropic/claude-opus-5-5 has no key now, so no model is set. Run /setup or /login anthropic to continue.",
		]);
	});

	test("the main model stays when its key still comes from the environment", async () => {
		const r = await logout({
			saved: { anthropic: KEY },
			args: "anthropic",
			env: { ANTHROPIC_API_KEY: "sk-env-key-0123456789" },
		});
		expect(r.switches).toEqual([]);
		expect(r.main()).toEqual(OPUS);
	});

	test("logging out of another provider keeps the main model", async () => {
		const r = await logout({
			saved: { anthropic: KEY, openai: KEY },
			args: "openai",
		});
		expect(r.switches).toEqual([]);
		expect(r.saved.has("anthropic")).toBe(true);
	});
});

describe("/login brings the waiting main model back", () => {
	test("a saved model whose key was missing at start is used again after /login", async () => {
		const r = await logout({
			command: "login",
			saved: {},
			main: NO_MODEL,
			waiting: OPUS,
			args: "anthropic",
			secret: KEY,
		});
		expect(r.saved.get("anthropic")).toBe(KEY);
		expect(r.switches).toEqual([["main", OPUS]]);
		expect(r.notices).toEqual([
			"info: Saved the anthropic key in the macOS Keychain.",
			"info: Main model is anthropic/claude-opus-5-5 again.",
		]);
	});

	test("a key for another provider leaves no model set", async () => {
		const r = await logout({
			command: "login",
			saved: {},
			main: NO_MODEL,
			waiting: OPUS,
			args: "openai",
			secret: KEY,
		});
		expect(r.switches).toEqual([]);
		expect(r.main()).toEqual(NO_MODEL);
	});
});

describe("envKeySet", () => {
	test("true only when the provider reads a set, non empty environment variable", () => {
		const env = (vars: Record<string, string>) => (name: string) => vars[name];
		expect(envKeySet({}, "anthropic", env({ ANTHROPIC_API_KEY: "k" }))).toBe(
			true,
		);
		expect(envKeySet({}, "anthropic", env({ ANTHROPIC_API_KEY: "" }))).toBe(
			false,
		);
		expect(envKeySet({}, "anthropic", env({}))).toBe(false);
		expect(
			envKeySet(
				{
					providers: {
						anthropic: {
							api: "anthropic_messages",
							apiKey: { keychain: true },
						},
					},
				},
				"anthropic",
				env({ ANTHROPIC_API_KEY: "k" }),
			),
		).toBe(false);
	});
});
