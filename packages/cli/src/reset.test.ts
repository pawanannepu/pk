import { describe, expect, test } from "bun:test";
import type { KeyLookupResult } from "@pk/provider";
import type { CommandContext } from "@pk/tui";
import type { KeyStore, StoreStatus } from "./keychain.ts";
import {
	isRemovableDataDir,
	type ResetInput,
	resetCommand,
	runReset,
	tildePath,
} from "./reset.ts";

const HOME = "/Users/me";

function fakeStore(
	saved: readonly string[],
	status: StoreStatus = { kind: "available", name: "test" },
): KeyStore & { readonly left: () => readonly string[] } {
	let keys = new Set(saved);
	return {
		status: () => status,
		get: (id): KeyLookupResult =>
			keys.has(id) ? { kind: "found", key: "k" } : { kind: "missing" },
		set: () => undefined,
		setSecret: () => undefined,
		remove(id) {
			if (!keys.has(id)) return false;
			keys = new Set([...keys].filter((k) => k !== id));
			return true;
		},
		left: () => [...keys],
	};
}

function harness(over: Partial<ResetInput> & { files?: readonly string[] }) {
	let files = new Set(over.files ?? [`${HOME}/.pk`]);
	const out: string[] = [];
	const err: string[] = [];
	const asked: string[] = [];
	const store = fakeStore(["openrouter", "anthropic"]);
	const input: ResetInput = {
		settings: {},
		store,
		dirs: [`${HOME}/.pk`, `${HOME}/.pk`, `${HOME}/.pk`],
		home: HOME,
		yes: false,
		interactive: true,
		getEnv: () => undefined,
		exists: (p) => files.has(p),
		remove: async (p) => {
			files = new Set([...files].filter((f) => f !== p));
		},
		io: {
			out: (t) => out.push(t),
			err: (t) => err.push(t),
			ask: async (prompt) => {
				asked.push(prompt);
				return "yes";
			},
		},
		...over,
	};
	return {
		input,
		store,
		out,
		err,
		asked,
		files: () => [...files],
	};
}

describe("pk reset", () => {
	test("after yes, removes every saved key, the data folder and the project's model choice", async () => {
		const h = harness({
			files: [`${HOME}/.pk`, "/work/app/.pk/settings.local.json"],
			projectLocal: "/work/app/.pk/settings.local.json",
		});
		expect(await runReset(h.input)).toBe(0);
		expect(h.asked).toEqual(["Type yes to continue: "]);
		expect(h.store.left()).toEqual([]);
		expect(h.files()).toEqual([]);
		const text = h.out.join("");
		expect(text).toContain("~/.pk (settings, chats, history, costs");
		expect(text).toContain("Removed the saved keys for anthropic, openrouter.");
		expect(text).toContain("Removed ~/.pk.");
		expect(text).toContain("Removed /work/app/.pk/settings.local.json.");
		expect(text).toContain("starts like a fresh install");
	});

	test("anything but yes removes nothing", async () => {
		const h = harness({
			io: {
				out: () => undefined,
				err: () => undefined,
				ask: async () => "no",
			},
		});
		expect(await runReset(h.input)).toBe(1);
		expect(h.store.left().length).toBe(2);
		expect(h.files()).toEqual([`${HOME}/.pk`]);
	});

	test("without a terminal it needs --yes, and with it never asks", async () => {
		const piped = harness({ interactive: false });
		expect(await runReset(piped.input)).toBe(2);
		expect(piped.err.join("")).toContain("add --yes");
		expect(piped.files()).toEqual([`${HOME}/.pk`]);
		const yes = harness({ interactive: false, yes: true });
		expect(await runReset(yes.input)).toBe(0);
		expect(yes.asked).toEqual([]);
		expect(yes.files()).toEqual([]);
	});

	test("never removes the home folder or a folder holding it", async () => {
		for (const dir of [HOME, "/Users", "/", `${HOME}/`]) {
			const h = harness({ dirs: [dir], files: [dir], yes: true });
			expect(await runReset(h.input)).toBe(1);
			expect(h.err.join("")).toContain("will not remove");
			expect(h.store.left().length).toBe(2);
			expect(h.files()).toEqual([dir]);
		}
	});

	test("an unavailable keychain still removes the files but reports a failure", async () => {
		const h = harness({
			yes: true,
			store: fakeStore([], { kind: "unavailable", reason: "no tool" }),
		});
		expect(await runReset(h.input)).toBe(1);
		expect(h.err.join("")).toContain("No keys were removed");
		expect(h.files()).toEqual([]);
	});

	test("names keys still set in the environment", async () => {
		const h = harness({
			yes: true,
			getEnv: (name) => (name === "OPENROUTER_API_KEY" ? "sk-x" : undefined),
		});
		await runReset(h.input);
		expect(h.out.join("")).toContain(
			"Still set in your environment, so pk keeps using them: OPENROUTER_API_KEY.",
		);
	});
});

/** Runs `/reset` with `answers` typed in turn; `running` is read at each check. */
async function slashReset(opts: {
	readonly answer?: string;
	readonly running?: readonly boolean[];
	readonly dir?: string;
	readonly env?: Readonly<Record<string, string>>;
}) {
	const notices: string[] = [];
	const printed: string[] = [];
	const asked: string[] = [];
	const running = [...(opts.running ?? [])];
	let started = 0;
	const dir = opts.dir ?? `${HOME}/.pk`;
	const ctx: CommandContext = {
		print: (title, lines) => printed.push(title, ...lines),
		notice: (level, text) => notices.push(`${level}: ${text}`),
		submit: () => {},
		quit: () => {},
		pick: async () => undefined,
		secret: async () => undefined,
		ask: async (title) => {
			asked.push(title);
			return opts.answer;
		},
		effort: async () => undefined,
		running: () => running.shift() ?? false,
		session: {
			events: (async function* () {})(),
			submit: () => {},
			respond: () => {},
			interrupt: () => {},
			setMode: () => {},
			mode: "normal",
		},
		info: {
			version: "0",
			projectRoot: "/p",
			home: HOME,
			model: { provider: "anthropic", model: "m" },
			mode: "normal",
			skipAllAvailable: false,
		},
	};
	await resetCommand({
		settings: {},
		dirs: [dir],
		home: HOME,
		projectLocal: "/p/.pk/settings.local.json",
		exists: () => true,
		getEnv: (name) => opts.env?.[name],
		start: () => {
			started += 1;
		},
	}).run("", ctx);
	return { notices, printed: printed.join("\n"), asked, started };
}

describe("/reset on the screen", () => {
	test("lists what goes, and yes starts the reset", async () => {
		const r = await slashReset({
			answer: " YES ",
			env: { OPENROUTER_API_KEY: "sk-x" },
		});
		expect(r.started).toBe(1);
		expect(r.printed).toContain("every API key and sign in");
		expect(r.printed).toContain("~/.pk (settings, chats");
		expect(r.printed).toContain("/p/.pk/settings.local.json");
		expect(r.printed).toContain("Still set in your environment");
		expect(r.printed).toContain("OPENROUTER_API_KEY");
		expect(r.printed).not.toContain("sk-x");
	});

	test("Esc or anything but yes removes nothing", async () => {
		for (const answer of [undefined, "", "y", "no"]) {
			const r = await slashReset(answer === undefined ? {} : { answer });
			expect(r.started).toBe(0);
			expect(r.notices).toEqual(["info: Nothing was removed."]);
		}
	});

	test("is refused while a turn runs, before and after the question", async () => {
		const before = await slashReset({ answer: "yes", running: [true] });
		expect(before.asked).toEqual([]);
		expect(before.started).toBe(0);
		const after = await slashReset({ answer: "yes", running: [false, true] });
		expect(after.started).toBe(0);
		expect(after.notices[0]).toContain("before /reset");
	});

	test("refuses a data folder that holds the home folder, without asking", async () => {
		const r = await slashReset({ answer: "yes", dir: "/Users" });
		expect(r.asked).toEqual([]);
		expect(r.started).toBe(0);
		expect(r.notices[0]).toContain("will not remove");
	});
});

describe("reset helpers", () => {
	test("isRemovableDataDir accepts pk folders and refuses home, its parents and relative paths", () => {
		expect(isRemovableDataDir(`${HOME}/.pk`, HOME)).toBe(true);
		expect(isRemovableDataDir(`${HOME}/.config/pk`, HOME)).toBe(true);
		expect(isRemovableDataDir("/tmp/pk-home", HOME)).toBe(true);
		expect(isRemovableDataDir(HOME, HOME)).toBe(false);
		expect(isRemovableDataDir(`${HOME}/`, HOME)).toBe(false);
		expect(isRemovableDataDir("/Users", HOME)).toBe(false);
		expect(isRemovableDataDir("/", HOME)).toBe(false);
		expect(isRemovableDataDir("pk", HOME)).toBe(false);
	});

	test("tildePath shows the home folder as ~", () => {
		expect(tildePath(`${HOME}/.pk`, HOME)).toBe("~/.pk");
		expect(tildePath(`${HOME}x/.pk`, HOME)).toBe(`${HOME}x/.pk`);
		expect(tildePath("/opt/pk", HOME)).toBe("/opt/pk");
	});
});
