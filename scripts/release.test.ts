import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	checksumsFile,
	checkTag,
	homebrewFormula,
	parseSums,
	releaseNotes,
} from "./release.ts";

describe("checkTag", () => {
	test("accepts v plus the package version", () => {
		expect(checkTag("v1.2.3", "1.2.3")).toBeUndefined();
		expect(checkTag("v1.0.0-rc.1", "1.0.0-rc.1")).toBeUndefined();
	});
	test("refuses a mismatch, a missing v and non semver", () => {
		expect(checkTag("v1.2.4", "1.2.3")).toContain("does not match");
		expect(checkTag("1.2.3", "1.2.3")).toContain("must start with v");
		expect(checkTag("v1.2", "1.2.3")).toContain("not v plus semver");
		expect(checkTag("v1.2.3", "01.2.3")).toContain("not semver");
	});
});

test("checksumsFile sorts by name, two spaces between", () => {
	expect(
		checksumsFile([
			{ name: "pk-linux-x64", sha256: "bb" },
			{ name: "install.sh", sha256: "aa" },
		]),
	).toBe("aa  install.sh\nbb  pk-linux-x64\n");
});

describe("releaseNotes", () => {
	const changelog = [
		"# Changelog",
		"",
		"## [Unreleased]",
		"",
		"## [1.1.0] - 2027-01-02",
		"",
		"### Added",
		"",
		"- Thing.",
		"",
		"## [1.0.0] - 2026-12-31",
		"",
		"- First.",
		"",
		"[1.1.0]: https://example.com",
	].join("\n");

	test("returns the section body", () => {
		expect(releaseNotes(changelog, "1.1.0")).toBe("### Added\n\n- Thing.\n");
		expect(releaseNotes(changelog, "1.0.0")).toBe("- First.\n");
	});
	test("undefined for a missing or empty section", () => {
		expect(releaseNotes(changelog, "2.0.0")).toBeUndefined();
		expect(releaseNotes(changelog, "Unreleased")).toBeUndefined();
	});
});

test("install.sh parses as POSIX sh", () => {
	const result = Bun.spawnSync([
		"sh",
		"-n",
		join(import.meta.dir, "..", "install.sh"),
	]);
	expect(result.exitCode).toBe(0);
});

describe("homebrewFormula", () => {
	const sha = (c: string) => c.repeat(64);
	const sums = parseSums(
		[
			`${sha("a")}  pk-darwin-arm64`,
			`${sha("b")}  pk-darwin-x64`,
			`${sha("c")}  pk-linux-arm64`,
			`${sha("d")} *pk-linux-x64`,
			`${sha("e")}  install.sh`,
			"",
		].join("\n"),
	);
	const input = {
		repo: "acme/pk",
		version: "1.2.3",
		sums,
		homepage: "https://acme.github.io/pk/",
	};

	test("parseSums reads both separators", () => {
		expect(sums.get("pk-linux-x64")).toBe(sha("d"));
		expect(sums.size).toBe(5);
	});

	test("each platform gets its own binary and checksum from the tagged release", () => {
		const rb = homebrewFormula(input);
		expect(rb).toContain('version "1.2.3"');
		expect(rb).toContain('homepage "https://acme.github.io/pk/"');
		for (const [asset, c] of [
			["pk-darwin-arm64", "a"],
			["pk-darwin-x64", "b"],
			["pk-linux-arm64", "c"],
			["pk-linux-x64", "d"],
		] as const) {
			expect(rb).toContain(
				`url "https://github.com/acme/pk/releases/download/v1.2.3/${asset}", using: PkCurlDownloadStrategy\n      sha256 "${sha(c)}"`,
			);
		}
		expect(rb).toContain('Dir["pk-*"].first) => "pk"');
		expect(rb).not.toContain("install.sh");
	});

	test("takes the .tar.xz when the release has one, and keeps the bare binary otherwise", () => {
		const withArchives = new Map([
			...sums,
			["pk-darwin-arm64.tar.xz", sha("f")],
			["pk-linux-x64.tar.xz", sha("9")],
		]);
		const rb = homebrewFormula({ ...input, sums: withArchives });
		expect(rb).toContain(
			`url "https://github.com/acme/pk/releases/download/v1.2.3/pk-darwin-arm64.tar.xz", using: PkCurlDownloadStrategy\n      sha256 "${sha("f")}"`,
		);
		expect(rb).toContain(
			`url "https://github.com/acme/pk/releases/download/v1.2.3/pk-linux-x64.tar.xz", using: PkCurlDownloadStrategy\n      sha256 "${sha("9")}"`,
		);
		expect(rb).toContain(
			`url "https://github.com/acme/pk/releases/download/v1.2.3/pk-darwin-x64", using: PkCurlDownloadStrategy`,
		);
	});

	test("downloads with a connect timeout and prints next steps after install", () => {
		const rb = homebrewFormula(input);
		expect(rb).toContain("class PkCurlDownloadStrategy < CurlDownloadStrategy");
		expect(rb).toContain('super + ["--connect-timeout", "10"]');
		expect(rb).toContain("def caveats");
		expect(rb).toContain("pk login");
		expect(rb).toContain("run pk reset before uninstalling");
	});

	test("a missing binary throws instead of writing a broken formula", () => {
		const partial = new Map([...sums].filter(([n]) => n !== "pk-linux-arm64"));
		expect(() => homebrewFormula({ ...input, sums: partial })).toThrow(
			"pk-linux-arm64",
		);
	});
});
