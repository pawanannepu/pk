import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { PkError } from "@pk/env";
import { isHomebrewInstall, releaseAssetName } from "./release.ts";

/** How often the start check asks for the latest release (spec 0039 AC-1). */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How long one release lookup may take. */
export const UPDATE_FETCH_TIMEOUT_MS = 5000;

/** A version as numbers, ignoring a leading `v` and anything after `-`. Pure. */
export function parseVersion(
	text: string,
): readonly [number, number, number] | undefined {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
	if (match === null) return undefined;
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** True when `latest` is a higher version than `current` (AC-2). Pure. */
export function isNewer(latest: string, current: string): boolean {
	const a = parseVersion(latest);
	const b = parseVersion(current);
	if (a === undefined || b === undefined) return false;
	for (let i = 0; i < 3; i++) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		if (x !== y) return x > y;
	}
	return false;
}

/** Whether the start check runs (AC-1): on unless turned off, and never for the placeholder repo. Pure. */
export function updateCheckEnabled(input: {
	readonly setting: boolean | undefined;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly repo: string;
}): boolean {
	if (input.setting === false) return false;
	const off = input.env.PK_NO_UPDATE_CHECK;
	if (off !== undefined && off !== "" && off !== "0") return false;
	return !input.repo.startsWith("OWNER/");
}

const field = (value: unknown, key: string): unknown =>
	typeof value === "object" && value !== null
		? Reflect.get(value, key)
		: undefined;

/** The version and assets of a GitHub release answer, or undefined when malformed. Pure. */
export function parseRelease(json: unknown): Release | undefined {
	const tag = field(json, "tag_name");
	const assets = field(json, "assets") ?? [];
	if (typeof tag !== "string" || !Array.isArray(assets)) return undefined;
	const pairs = assets.flatMap((asset: unknown) => {
		const name = field(asset, "name");
		const url = field(asset, "browser_download_url");
		return typeof name === "string" &&
			typeof url === "string" &&
			url.startsWith("https://")
			? [[name, url] as const]
			: [];
	});
	return { version: tag.replace(/^v/, ""), assets: new Map(pairs) };
}

/** One release. */
export interface Release {
	readonly version: string;
	readonly assets: ReadonlyMap<string, string>;
}

/** The `fetch` the updater uses. */
export type UpdateFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Looks up the latest release; throws a plain message on failure. */
export async function latestRelease(
	repo: string,
	fetch: UpdateFetch,
	signal: AbortSignal,
): Promise<Release> {
	const response = await fetch(
		`https://api.github.com/repos/${repo}/releases/latest`,
		{
			headers: {
				accept: "application/vnd.github+json",
				"user-agent": "pk-updater",
			},
			signal,
		},
	);
	if (!response.ok)
		throw new UpdateError(
			`The release lookup answered HTTP ${response.status}.`,
		);
	const release = parseRelease(await response.json().catch(() => undefined));
	if (release === undefined)
		throw new UpdateError("The release lookup sent a malformed answer.");
	return release;
}

/** An update failure, with a message for the user (code `cli.update`). */
export class UpdateError extends PkError {
	constructor(message: string) {
		super("cli.update", message);
	}
}

/** `SHA256SUMS` lines as name to hash. Pure. */
export function parseChecksums(text: string): ReadonlyMap<string, string> {
	return new Map(
		text.split("\n").flatMap((line) => {
			const match = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line.trim());
			return match === null
				? []
				: [[match[2] ?? "", (match[1] ?? "").toLowerCase()] as const];
		}),
	);
}

/** The cached result of the last check. */
interface UpdateCache {
	readonly checkedAt: number;
	readonly latest?: string;
}

/** The cache file's content, or undefined when malformed. Pure. */
export function parseUpdateCache(text: string): UpdateCache | undefined {
	try {
		const json: unknown = JSON.parse(text);
		const checkedAt = field(json, "checkedAt");
		const latest = field(json, "latest");
		if (typeof checkedAt !== "number") return undefined;
		return typeof latest === "string" ? { checkedAt, latest } : { checkedAt };
	} catch {
		return undefined;
	}
}

/** How to install a newer pk: `brew upgrade pk` for a Homebrew install, else `pk update`. Pure. */
export function upgradeCommand(execPath: string): string {
	return isHomebrewInstall(execPath) ? "brew upgrade pk" : "pk update";
}

/** The notice for a newer version, or undefined. Pure. */
export function updateNoticeText(
	latest: string | undefined,
	current: string,
	upgrade = "pk update",
): string | undefined {
	return latest !== undefined && isNewer(latest, current)
		? `pk ${latest} is available (you have ${current}). Run ${upgrade} to install it.`
		: undefined;
}

/**
 * The start check (AC-1): answers at once from the cache, and refreshes the cache in the background
 * when it is a day old. Never throws and never waits on the network.
 */
export async function startupUpdateNotice(input: {
	readonly cachePath: string;
	readonly read: (path: string) => Promise<string | undefined>;
	readonly write: (path: string, text: string) => Promise<void>;
	readonly fetch: UpdateFetch;
	readonly now: () => number;
	readonly current: string;
	readonly repo: string;
	/** This binary's path, to name the right upgrade command; `pk update` when absent. */
	readonly execPath?: string;
}): Promise<string | undefined> {
	const text = await input.read(input.cachePath).catch(() => undefined);
	const cache = text === undefined ? undefined : parseUpdateCache(text);
	if (
		cache === undefined ||
		input.now() - cache.checkedAt >= UPDATE_CHECK_INTERVAL_MS
	) {
		void latestRelease(
			input.repo,
			input.fetch,
			AbortSignal.timeout(UPDATE_FETCH_TIMEOUT_MS),
		)
			.then((release) =>
				input.write(
					input.cachePath,
					`${JSON.stringify({ checkedAt: input.now(), latest: release.version })}\n`,
				),
			)
			.catch(() =>
				input.write(
					input.cachePath,
					`${JSON.stringify({ checkedAt: input.now(), latest: cache?.latest })}\n`,
				),
			)
			.catch(() => undefined);
	}
	return updateNoticeText(
		cache?.latest,
		input.current,
		input.execPath === undefined ? undefined : upgradeCommand(input.execPath),
	);
}

/** What `pk update` needs (AC-3, AC-4). */
export interface UpdateDeps {
	readonly repo: string;
	readonly current: string;
	readonly execPath: string;
	readonly platform: string;
	readonly arch: string;
	readonly fetch: UpdateFetch;
	readonly out: (line: string) => void;
	/** Runs the new binary with `--version`; its stdout. */
	readonly probe?: (path: string) => string | undefined;
}

const defaultProbe = (path: string): string | undefined => {
	const result = spawnSync(path, ["--version"], {
		encoding: "utf8",
		timeout: 15_000,
	});
	return result.status === 0 ? result.stdout : undefined;
};

async function download(url: string, fetch: UpdateFetch): Promise<Uint8Array> {
	const response = await fetch(url, {
		headers: { "user-agent": "pk-updater" },
		signal: AbortSignal.timeout(300_000),
	});
	if (!response.ok)
		throw new UpdateError(`The download answered HTTP ${response.status}.`);
	return new Uint8Array(await response.arrayBuffer());
}

/**
 * `pk update [--check]` (AC-3, AC-4): finds the latest release; with `check` only reports. Otherwise
 * downloads this platform's binary, verifies its SHA 256 against the release's SHA256SUMS, checks it
 * runs, and swaps it in with one rename. Nothing is replaced until every check passes.
 */
export async function runUpdate(
	deps: UpdateDeps,
	check: boolean,
): Promise<void> {
	if (deps.repo.startsWith("OWNER/")) {
		throw new UpdateError(
			"This build of pk has no release repository set, so it cannot update itself.",
		);
	}
	const release = await latestRelease(
		deps.repo,
		deps.fetch,
		AbortSignal.timeout(30_000),
	);
	if (!isNewer(release.version, deps.current)) {
		deps.out(
			`pk ${deps.current} is up to date (latest release ${release.version}).`,
		);
		return;
	}
	if (check) {
		deps.out(
			`pk ${release.version} is available (you have ${deps.current}). Run ${upgradeCommand(deps.execPath)} to install it.`,
		);
		return;
	}
	// Homebrew owns this binary: replacing it here would leave Homebrew's records wrong.
	if (isHomebrewInstall(deps.execPath)) {
		throw new UpdateError(
			`pk was installed with Homebrew. Run brew upgrade pk to install ${release.version}.`,
		);
	}
	const name = basename(deps.execPath);
	if (name === "bun" || name === "node") {
		throw new UpdateError(
			"pk is running from source; pk update replaces only an installed pk binary.",
		);
	}
	const asset = releaseAssetName(deps.platform, deps.arch);
	const binaryUrl = asset === undefined ? undefined : release.assets.get(asset);
	const sumsUrl = release.assets.get("SHA256SUMS");
	if (asset === undefined || binaryUrl === undefined) {
		throw new UpdateError(
			`Release ${release.version} has no binary for ${deps.platform} ${deps.arch}.`,
		);
	}
	if (sumsUrl === undefined) {
		throw new UpdateError(
			`Release ${release.version} has no SHA256SUMS, so the download cannot be verified.`,
		);
	}
	deps.out(`Downloading pk ${release.version} (${asset})...`);
	const sums = parseChecksums(
		new TextDecoder().decode(await download(sumsUrl, deps.fetch)),
	);
	const expected = sums.get(asset);
	if (expected === undefined)
		throw new UpdateError(`SHA256SUMS lists no ${asset}.`);
	const bytes = await download(binaryUrl, deps.fetch);
	const actual = createHash("sha256").update(bytes).digest("hex");
	if (actual !== expected) {
		throw new UpdateError(
			`The download's SHA 256 does not match SHA256SUMS (got ${actual.slice(0, 12)}..., want ${expected.slice(0, 12)}...). Nothing was changed.`,
		);
	}
	const temp = `${deps.execPath}.update-${process.pid}`;
	try {
		writeFileSync(temp, bytes, { mode: 0o755 });
		const version = (deps.probe ?? defaultProbe)(temp);
		if (version === undefined || !version.includes(release.version)) {
			throw new UpdateError(
				"The new binary did not run correctly. Nothing was changed.",
			);
		}
		renameSync(temp, deps.execPath);
	} catch (error) {
		try {
			unlinkSync(temp);
		} catch {
			// not written
		}
		const code =
			typeof error === "object" && error !== null
				? Reflect.get(error, "code")
				: undefined;
		if (code === "EACCES" || code === "EPERM") {
			throw new UpdateError(
				`pk cannot write to ${deps.execPath}. Run pk update with the rights to change it, or reinstall with install.sh.`,
			);
		}
		throw error;
	}
	deps.out(`Updated pk ${deps.current} -> ${release.version}.`);
}
