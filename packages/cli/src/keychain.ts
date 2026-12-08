import { PkError } from "@pk/env";
import type { KeyLookup, KeyLookupResult } from "@pk/provider";
import type { ProviderId } from "@pk/schema";

/** One run of an OS tool; `undefined` when the tool could not be started (not installed). */
export interface ToolRun {
	readonly status: number | null;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs `cmd args`, writing `stdin` to it, with a 10 second timeout (spec 0017 AC-1). */
export type RunTool = (
	cmd: string,
	args: readonly string[],
	stdin: string,
) => ToolRun | undefined;

/** Whether a credential store works here. */
export type StoreStatus =
	| { readonly kind: "available"; readonly name: string }
	| { readonly kind: "unavailable"; readonly reason: string };

/** The OS credential store, one entry per provider (service `pk`, account `<providerId>`). */
export interface KeyStore {
	status(): StoreStatus;
	get(id: ProviderId): KeyLookupResult;
	/** Saves the key. Throws `KeychainError` when the tool fails or the key is not plausible. */
	set(id: ProviderId, key: string): void;
	/** True when a key was removed, false when none was saved. */
	remove(id: ProviderId): boolean;
	/** Saves a base64url secret, such as subscription tokens, under `account` (spec 0029 AC-5). Read it with `get`. */
	setSecret(account: string, value: string): void;
}

/** A credential store failure (`cli.keychain`), with a message fit to print. */
export class KeychainError extends PkError {
	constructor(message: string) {
		super("cli.keychain", message);
	}
}

/** The service name every entry uses. */
export const KEYCHAIN_SERVICE = "pk";

/** 8 to 512 printable ASCII characters, no space, quote or backslash (spec 0017 AC-3). Pure. */
export function isPlausibleKey(key: string): boolean {
	return /^[\x21\x23-\x26\x28-\x5b\x5d-\x7e]{8,512}$/.test(key);
}

/** Base64url, 1 to 16,384 characters: what `setSecret` accepts (spec 0029 AC-5). Pure. */
export function isPlausibleSecret(value: string): boolean {
	return /^[A-Za-z0-9_-]{1,16384}$/.test(value);
}

const checkSecret = (value: string): void => {
	if (!isPlausibleSecret(value))
		throw new KeychainError("That secret cannot be stored in the keychain.");
};

/** The text `security -i` reads to save a key; the key is never an argument (AC-1). Pure. */
export function macAddLine(id: ProviderId, key: string): string {
	return `add-generic-password -U -s "${KEYCHAIN_SERVICE}" -a "${id}" -l "pk ${id}" -w "${key}"\n`;
}

/** The macOS store through `/usr/bin/security`. */
function macStore(run: RunTool): KeyStore {
	const name = "macOS Keychain";
	const save = (account: string, value: string): void => {
		const out = run("security", ["-i"], macAddLine(account, value));
		if (out === undefined || out.status !== 0)
			throw new KeychainError(
				`The macOS Keychain did not save the key${out?.stderr ? `: ${out.stderr.trim()}` : "."}`,
			);
	};
	return {
		status() {
			const probe = run("security", ["list-keychains"], "");
			return probe !== undefined && probe.status === 0
				? { kind: "available", name }
				: { kind: "unavailable", reason: "the security tool did not run" };
		},
		get(id) {
			const out = run(
				"security",
				["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", id, "-w"],
				"",
			);
			if (out === undefined)
				return { kind: "unavailable", reason: "the security tool did not run" };
			if (out.status === 0) {
				const key = out.stdout.replace(/\r?\n$/, "");
				return key === "" ? { kind: "missing" } : { kind: "found", key };
			}
			return { kind: "missing" };
		},
		set(id, key) {
			if (!isPlausibleKey(key))
				throw new KeychainError("That does not look like an API key.");
			save(id, key);
		},
		setSecret(account, value) {
			checkSecret(value);
			save(account, value);
		},
		remove(id) {
			const out = run(
				"security",
				["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", id],
				"",
			);
			return out !== undefined && out.status === 0;
		},
	};
}

const NOT_INSTALLED = "secret-tool is not installed (install libsecret-tools)";
const NO_SERVICE =
	"no Secret Service is running (start GNOME Keyring or KWallet)";

/** The Linux store through `secret-tool` (libsecret). */
function linuxStore(run: RunTool): KeyStore {
	const name = "Secret Service";
	const attrs = (id: ProviderId) => [
		"service",
		KEYCHAIN_SERVICE,
		"account",
		id,
	];
	const lookup = (id: ProviderId): KeyLookupResult => {
		const out = run("secret-tool", ["lookup", ...attrs(id)], "");
		if (out === undefined)
			return { kind: "unavailable", reason: NOT_INSTALLED };
		if (out.status === 0) {
			const key = out.stdout.replace(/\r?\n$/, "");
			return key === "" ? { kind: "missing" } : { kind: "found", key };
		}
		// lookup exits 1 with nothing on stderr when the entry is simply absent.
		return out.stderr.trim() === ""
			? { kind: "missing" }
			: { kind: "unavailable", reason: NO_SERVICE };
	};
	const save = (account: string, value: string): void => {
		const out = run(
			"secret-tool",
			["store", `--label=pk ${account}`, ...attrs(account)],
			value,
		);
		if (out === undefined)
			throw new KeychainError(
				`The keychain is not available: ${NOT_INSTALLED}.`,
			);
		if (out.status !== 0)
			throw new KeychainError(`The keychain is not available: ${NO_SERVICE}.`);
	};
	return {
		status() {
			const probe = lookup("pk-probe");
			return probe.kind === "unavailable" ? probe : { kind: "available", name };
		},
		get: lookup,
		set(id, key) {
			if (!isPlausibleKey(key))
				throw new KeychainError("That does not look like an API key.");
			save(id, key);
		},
		setSecret(account, value) {
			checkSecret(value);
			save(account, value);
		},
		remove(id) {
			if (lookup(id).kind !== "found") return false;
			const out = run("secret-tool", ["clear", ...attrs(id)], "");
			return out !== undefined && out.status === 0;
		},
	};
}

/** A store for a platform without one: always unavailable (AC-2). */
function noStore(platform: string): KeyStore {
	const reason = `no supported keychain on ${platform}`;
	return {
		status: () => ({ kind: "unavailable", reason }),
		get: () => ({ kind: "unavailable", reason }),
		set() {
			throw new KeychainError(`The keychain is not available: ${reason}.`);
		},
		setSecret() {
			throw new KeychainError(`The keychain is not available: ${reason}.`);
		},
		remove: () => false,
	};
}

/** The store for this platform (spec 0017 AC-1, AC-2). */
export function createKeyStore(platform: string, run: RunTool): KeyStore {
	switch (platform) {
		case "darwin":
			return macStore(run);
		case "linux":
			return linuxStore(run);
		default:
			return noStore(platform);
	}
}

/** The saved keys of this process: lookups cached, login and logout keep it current (AC-7). */
export interface KeyCache {
	readonly lookup: KeyLookup;
	/** Every key read or saved so far, for redaction. */
	keys(): readonly string[];
	saved(id: ProviderId, key: string): void;
	removed(id: ProviderId): void;
}

/** Wraps a store in a per process cache. */
export function createKeyCache(store: KeyStore): KeyCache {
	const cache = new Map<ProviderId, KeyLookupResult>();
	return {
		lookup(id) {
			const hit = cache.get(id);
			if (hit !== undefined) return hit;
			const result = store.get(id);
			cache.set(id, result);
			return result;
		},
		keys: () =>
			[...cache.values()].flatMap((r) => (r.kind === "found" ? [r.key] : [])),
		saved(id, key) {
			cache.set(id, { kind: "found", key });
		},
		removed(id) {
			cache.set(id, { kind: "missing" });
		},
	};
}
