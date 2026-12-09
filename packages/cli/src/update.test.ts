import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	isNewer,
	parseChecksums,
	parseRelease,
	parseUpdateCache,
	runUpdate,
	startupUpdateNotice,
	UPDATE_CHECK_INTERVAL_MS,
	UpdateError,
	type UpdateFetch,
	updateCheckEnabled,
	updateNoticeText,
	upgradeCommand,
} from "./update.ts";

const REPO = "acme/pk";
const sha = (bytes: Uint8Array | string) =>
	createHash("sha256").update(bytes).digest("hex");

describe("versions and parsing (spec 0039)", () => {
	test("isNewer", () => {
		expect(isNewer("0.2.0", "0.1.9")).toBe(true);
		expect(isNewer("v1.0.0", "0.9.9-dev")).toBe(true);
		expect(isNewer("0.1.0", "0.1.0")).toBe(false);
		expect(isNewer("0.1.0", "0.2.0")).toBe(false);
		expect(isNewer("junk", "0.1.0")).toBe(false);
	});
	test("checksums, releases and the cache", () => {
		const a = "a".repeat(64);
		expect(parseChecksums(`${a}  pk-darwin-arm64\n\nbad line\n`)).toEqual(
			new Map([["pk-darwin-arm64", a]]),
		);
		expect(
			parseRelease({
				tag_name: "v0.3.0",
				assets: [
					{
						name: "pk-linux-x64",
						browser_download_url: "https://x/pk-linux-x64",
					},
					{ name: "evil", browser_download_url: "http://x/evil" },
				],
			}),
		).toEqual({
			version: "0.3.0",
			assets: new Map([["pk-linux-x64", "https://x/pk-linux-x64"]]),
		});
		expect(parseRelease({ assets: [] })).toBeUndefined();
		expect(parseUpdateCache('{"checkedAt":5,"latest":"1.0.0"}')).toEqual({
			checkedAt: 5,
			latest: "1.0.0",
		});
		expect(parseUpdateCache("{")).toBeUndefined();
	});
	test("enabled: setting, env and the placeholder repo (AC-1)", () => {
		expect(
			updateCheckEnabled({ setting: undefined, env: {}, repo: REPO }),
		).toBe(true);
		expect(updateCheckEnabled({ setting: false, env: {}, repo: REPO })).toBe(
			false,
		);
		expect(
			updateCheckEnabled({
				setting: undefined,
				env: { PK_NO_UPDATE_CHECK: "1" },
				repo: REPO,
			}),
		).toBe(false);
		expect(
			updateCheckEnabled({ setting: undefined, env: {}, repo: "OWNER/pk" }),
		).toBe(false);
		expect(updateNoticeText("0.2.0", "0.1.0")).toBe(
			"pk 0.2.0 is available (you have 0.1.0). Run pk update to install it.",
		);
		expect(updateNoticeText("0.1.0", "0.1.0")).toBeUndefined();
	});
});

function releaseFetch(
	files: Record<string, Uint8Array | string>,
	version = "0.2.0",
): { fetch: UpdateFetch; urls: string[] } {
	const urls: string[] = [];
	return {
		urls,
		fetch: async (url) => {
			urls.push(url);
			if (url === `https://api.github.com/repos/${REPO}/releases/latest`) {
				return Response.json({
					tag_name: `v${version}`,
					assets: Object.keys(files).map((name) => ({
						name,
						browser_download_url: `https://dl.test/${name}`,
					})),
				});
			}
			const name = url.replace("https://dl.test/", "");
			const body = files[name];
			return body === undefined
				? new Response("no", { status: 404 })
				: new Response(body);
		},
	};
}

describe("the start check (AC-1)", () => {
	test("answers from the cache and refreshes only when a day old", async () => {
		const written: string[] = [];
		const done = Promise.withResolvers<void>();
		const s = releaseFetch({});
		const base = {
			cachePath: "/state/update-check.json",
			write: async (_p: string, text: string) => {
				written.push(text);
				done.resolve();
			},
			fetch: s.fetch,
			current: "0.1.0",
			repo: REPO,
		};
		const fresh = await startupUpdateNotice({
			...base,
			read: async () => JSON.stringify({ checkedAt: 1000, latest: "0.2.0" }),
			now: () => 2000,
		});
		expect(fresh).toContain("pk 0.2.0 is available");
		expect(s.urls).toEqual([]);

		const stale = await startupUpdateNotice({
			...base,
			read: async () => undefined,
			now: () => 1000 + UPDATE_CHECK_INTERVAL_MS,
		});
		expect(stale).toBeUndefined();
		await done.promise;
		expect(JSON.parse(written[0] ?? "{}")).toEqual({
			checkedAt: 1000 + UPDATE_CHECK_INTERVAL_MS,
			latest: "0.2.0",
		});
	});
});

describe("pk update (AC-2 to AC-4)", () => {
	const setup = () => {
		const dir = mkdtempSync(join(tmpdir(), "pk-update-"));
		const execPath = join(dir, "pk");
		writeFileSync(execPath, "old binary", { mode: 0o755 });
		return { dir, execPath };
	};
	const NEW = "new binary 0.2.0";
	const deps = (
		execPath: string,
		fetch: UpdateFetch,
		out: string[],
		probe = (_p: string): string | undefined => "pk 0.2.0\n",
	) => ({
		repo: REPO,
		current: "0.1.0",
		execPath,
		platform: "darwin",
		arch: "arm64",
		fetch,
		out: (line: string) => out.push(line),
		probe,
	});

	test("downloads, verifies and swaps the binary", async () => {
		const { execPath } = setup();
		const out: string[] = [];
		const s = releaseFetch({
			"pk-darwin-arm64": NEW,
			SHA256SUMS: `${sha(NEW)}  pk-darwin-arm64\n`,
		});
		await runUpdate(deps(execPath, s.fetch, out), false);
		expect(readFileSync(execPath, "utf8")).toBe(NEW);
		expect(out.at(-1)).toBe("Updated pk 0.1.0 -> 0.2.0.");
		expect(existsSync(`${execPath}.update-${process.pid}`)).toBe(false);
	});

	test("a Homebrew install is left to brew upgrade, and nothing is downloaded", async () => {
		const out: string[] = [];
		const s = releaseFetch({
			"pk-darwin-arm64": NEW,
			SHA256SUMS: `${sha(NEW)}  pk-darwin-arm64\n`,
		});
		const brewed = "/opt/homebrew/Cellar/pk/0.1.0/bin/pk";
		await expect(runUpdate(deps(brewed, s.fetch, out), false)).rejects.toThrow(
			"pk was installed with Homebrew. Run brew upgrade pk",
		);
		await runUpdate(deps(brewed, s.fetch, out), true);
		expect(out.at(-1)).toBe(
			"pk 0.2.0 is available (you have 0.1.0). Run brew upgrade pk to install it.",
		);
	});

	test("the upgrade command follows how pk was installed", () => {
		expect(upgradeCommand("/opt/homebrew/Cellar/pk/1.0.0/bin/pk")).toBe(
			"brew upgrade pk",
		);
		expect(upgradeCommand("/Users/me/.local/bin/pk")).toBe("pk update");
		expect(updateNoticeText("0.2.0", "0.1.0", "brew upgrade pk")).toBe(
			"pk 0.2.0 is available (you have 0.1.0). Run brew upgrade pk to install it.",
		);
	});

	test("a checksum mismatch changes nothing", async () => {
		const { execPath } = setup();
		const s = releaseFetch({
			"pk-darwin-arm64": NEW,
			SHA256SUMS: `${"0".repeat(64)}  pk-darwin-arm64\n`,
		});
		await expect(runUpdate(deps(execPath, s.fetch, []), false)).rejects.toThrow(
			"does not match",
		);
		expect(readFileSync(execPath, "utf8")).toBe("old binary");
	});

	test("a binary that does not run changes nothing", async () => {
		const { execPath } = setup();
		const s = releaseFetch({
			"pk-darwin-arm64": NEW,
			SHA256SUMS: `${sha(NEW)}  pk-darwin-arm64\n`,
		});
		await expect(
			runUpdate(
				deps(execPath, s.fetch, [], () => undefined),
				false,
			),
		).rejects.toThrow("did not run");
		expect(readFileSync(execPath, "utf8")).toBe("old binary");
		expect(existsSync(`${execPath}.update-${process.pid}`)).toBe(false);
	});

	test("--check reports; up to date says so; no SHA256SUMS refuses", async () => {
		const { execPath } = setup();
		const out: string[] = [];
		await runUpdate(deps(execPath, releaseFetch({}).fetch, out), true);
		expect(out).toEqual([
			"pk 0.2.0 is available (you have 0.1.0). Run pk update to install it.",
		]);
		await runUpdate(
			deps(execPath, releaseFetch({}, "0.1.0").fetch, out),
			false,
		);
		expect(out.at(-1)).toBe("pk 0.1.0 is up to date (latest release 0.1.0).");
		await expect(
			runUpdate(
				deps(execPath, releaseFetch({ "pk-darwin-arm64": NEW }).fetch, []),
				false,
			),
		).rejects.toThrow("no SHA256SUMS");
	});

	test("refuses from source and for the placeholder repo", async () => {
		const out: string[] = [];
		const s = releaseFetch({});
		await expect(
			runUpdate({ ...deps("/usr/bin/bun", s.fetch, out) }, false),
		).rejects.toThrow("running from source");
		await expect(
			runUpdate({ ...deps("/x/pk", s.fetch, out), repo: "OWNER/pk" }, false),
		).rejects.toBeInstanceOf(UpdateError);
	});
});
