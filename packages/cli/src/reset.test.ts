import { describe, expect, test } from "bun:test";
import type { KeyLookupResult } from "@pk/provider";
import type { KeyStore, StoreStatus } from "./keychain.ts";
import {
	isRemovableDataDir,
	type ResetInput,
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
