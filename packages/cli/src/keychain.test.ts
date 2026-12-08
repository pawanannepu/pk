import { describe, expect, test } from "bun:test";
import type { Settings } from "@pk/schema";
import { createBashTool, createMemoryFileSystem } from "@pk/tools";
import {
	createKeyCache,
	createKeyStore,
	isPlausibleKey,
	KeychainError,
	macAddLine,
	type RunTool,
	type ToolRun,
} from "./keychain.ts";
import { loginProviders, runLogin, runLogout } from "./login.ts";

interface Call {
	readonly cmd: string;
	readonly args: readonly string[];
	readonly stdin: string;
}

/** A fake OS tool: answers by the first argument, records every call. */
function fakeTool(answer: (call: Call) => ToolRun | undefined) {
	const calls: Call[] = [];
	const run: RunTool = (cmd, args, stdin) => {
		const call = { cmd, args, stdin };
		calls.push(call);
		return answer(call);
	};
	return { run, calls };
}

const ok = (stdout = ""): ToolRun => ({ status: 0, stdout, stderr: "" });
const KEY = "sk-test-abcdefghijklmnop";

describe("key validation (spec 0017 AC-3)", () => {
	test("plausible keys only", () => {
		expect(isPlausibleKey(KEY)).toBe(true);
		for (const bad of [
			"short",
			"has space here",
			'quote"inside',
			"back\\slash",
			"x".repeat(513),
			"tab\tkey12345",
		])
			expect(isPlausibleKey(bad)).toBe(false);
	});
});

describe("macOS store (spec 0017 AC-1)", () => {
	test("the key goes to security -i over stdin, never on argv", () => {
		const tool = fakeTool(() => ok());
		createKeyStore("darwin", tool.run).set("openai", KEY);
		const call = tool.calls[0];
		expect(call?.args).toEqual(["-i"]);
		expect(call?.args.join(" ")).not.toContain(KEY);
		expect(call?.stdin).toBe(macAddLine("openai", KEY));
		expect(call?.stdin).toBe(
			`add-generic-password -U -s "pk" -a "openai" -l "pk openai" -w "${KEY}"\n`,
		);
	});
	test("get reads -w output; a failed lookup is missing; remove reports", () => {
		const store = createKeyStore(
			"darwin",
			fakeTool(({ args }) =>
				args[0] === "find-generic-password"
					? args.includes("openai")
						? ok(`${KEY}\n`)
						: { status: 44, stdout: "", stderr: "not found" }
					: args[0] === "delete-generic-password"
						? { status: 44, stdout: "", stderr: "" }
						: ok(),
			).run,
		);
		expect(store.get("openai")).toEqual({ kind: "found", key: KEY });
		expect(store.get("groq")).toEqual({ kind: "missing" });
		expect(store.remove("groq")).toBe(false);
		expect(store.status()).toEqual({
			kind: "available",
			name: "macOS Keychain",
		});
	});
	test("an implausible key is refused before any tool runs", () => {
		const tool = fakeTool(() => ok());
		expect(() =>
			createKeyStore("darwin", tool.run).set("openai", "bad key"),
		).toThrow(KeychainError);
		expect(tool.calls).toEqual([]);
	});
});

describe("Linux store (spec 0017 AC-1, AC-2)", () => {
	test("store takes the key on stdin with service and account attributes", () => {
		const tool = fakeTool(() => ok());
		createKeyStore("linux", tool.run).set("groq", KEY);
		expect(tool.calls[0]).toEqual({
			cmd: "secret-tool",
			args: ["store", "--label=pk groq", "service", "pk", "account", "groq"],
			stdin: KEY,
		});
	});
	test("status: not installed, no service, available", () => {
		expect(createKeyStore("linux", () => undefined).status()).toEqual({
			kind: "unavailable",
			reason: "secret-tool is not installed (install libsecret-tools)",
		});
		expect(
			createKeyStore("linux", () => ({
				status: 1,
				stdout: "",
				stderr: "Cannot autolaunch D-Bus",
			})).status(),
		).toEqual({
			kind: "unavailable",
			reason: "no Secret Service is running (start GNOME Keyring or KWallet)",
		});
		expect(
			createKeyStore("linux", () => ({
				status: 1,
				stdout: "",
				stderr: "",
			})).status(),
		).toEqual({ kind: "available", name: "Secret Service" });
	});
	test("another platform has no store", () => {
		expect(createKeyStore("win32", () => ok()).status()).toEqual({
			kind: "unavailable",
			reason: "no supported keychain on win32",
		});
	});
});

describe("the key cache (spec 0017 AC-7)", () => {
	test("reads once, follows login and logout, and lists keys for redaction", () => {
		const tool = fakeTool(() => ok(`${KEY}\n`));
		const cache = createKeyCache(createKeyStore("darwin", tool.run));
		cache.lookup("openai");
		cache.lookup("openai");
		expect(tool.calls).toHaveLength(1);
		expect(cache.keys()).toEqual([KEY]);
		cache.saved("groq", "gsk-another-key-123");
		cache.removed("openai");
		expect(cache.keys()).toEqual(["gsk-another-key-123"]);
		expect(cache.lookup("openai")).toEqual({ kind: "missing" });
	});
});

describe("pk login and pk logout (spec 0017 AC-4)", () => {
	const settings: Settings = {
		providers: {
			local: { api: "openai_chat", baseURL: "http://localhost:1/v1" },
		},
	};
	const io = (secret: string | undefined) => {
		const out: string[] = [];
		const err: string[] = [];
		return {
			out,
			err,
			io: {
				out: (t: string) => out.push(t),
				err: (t: string) => err.push(t),
				readSecret: async () => secret,
			},
		};
	};

	test("the provider list skips entries without a key source", () => {
		// The presets with a key (spec 0018 AC-1); ollama, lmstudio and the keyless local entry are skipped.
		expect(loginProviders(settings)).toEqual([
			"anthropic",
			"deepseek",
			"gemini",
			"groq",
			"mistral",
			"openai",
			"openrouter",
			"together",
			"xai",
		]);
	});

	test("saves the key and says where; an unknown provider is a usage error", async () => {
		const tool = fakeTool(() => ok());
		const store = createKeyStore("darwin", tool.run);
		const a = io(KEY);
		expect(
			await runLogin({ provider: "openai", settings, store, io: a.io }),
		).toBe(0);
		expect(a.out).toEqual(["Saved the openai key in the macOS Keychain.\n"]);
		const b = io(KEY);
		expect(
			await runLogin({ provider: "nope", settings, store, io: b.io }),
		).toBe(2);
		expect(b.err.join("")).toContain("openai, openrouter");
	});

	test("an unavailable store prints the reason and the env alternative", async () => {
		const store = createKeyStore("linux", () => undefined);
		const a = io(KEY);
		expect(
			await runLogin({ provider: "openai", settings, store, io: a.io }),
		).toBe(1);
		expect(a.err.join("")).toContain("install libsecret-tools");
		expect(a.err.join("")).toContain("environment variable");
	});

	test("logout removes or says none was saved", () => {
		const store = createKeyStore("darwin", fakeTool(() => ok()).run);
		const a = io(undefined);
		expect(runLogout({ provider: "openai", settings, store, io: a.io })).toBe(
			0,
		);
		expect(a.out).toEqual(["Removed the openai key.\n"]);
	});
});

describe("saved keys are redacted from tool output (spec 0017 AC-7)", () => {
	test("a key read from the keychain never appears in a bash result", async () => {
		const cache = createKeyCache(
			createKeyStore("darwin", () => ok(`${KEY}\n`)),
		);
		cache.lookup("openai");
		const tool = createBashTool({
			shell: "/bin/bash",
			env: {},
			secrets: () => cache.keys(),
			run: async () => ({
				output: `token=${KEY}\n`,
				cutBytes: 0,
				timedOut: false,
				aborted: false,
				exitCode: 0,
			}),
		});
		const v = tool.validate({ command: "env" });
		if (!v.ok) throw new Error("bad input");
		const outcome = await tool.execute(v.input, {
			signal: new AbortController().signal,
			projectRoot: "/p",
			fs: createMemoryFileSystem("/p"),
			ledger: new Map(),
		});
		const text = JSON.stringify(outcome);
		expect(text).not.toContain(KEY);
		expect(text).toContain("token=");
	});
});
