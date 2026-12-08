import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checksumsFile, checkTag, releaseNotes } from "./release.ts";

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
