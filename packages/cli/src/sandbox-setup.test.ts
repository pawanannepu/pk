import { describe, expect, test } from "bun:test";
import type { Settings } from "@pk/schema";
import { onPath, type SandboxProbe, sandboxSetup } from "./sandbox-setup.ts";

const probe = (over: Partial<SandboxProbe> = {}): SandboxProbe => ({
	platform: "darwin",
	env: { PATH: "/usr/bin:/bin", TMPDIR: "/var/folders/x/T/" },
	home: "/Users/me",
	exists: (p) => p === "/usr/bin/sandbox-exec" || p === "/usr/bin/bwrap",
	realpath: (p) => (p.startsWith("/var/") ? `/private${p}` : p),
	...over,
});

const settings = (sandbox?: Settings["sandbox"]): Settings =>
	(sandbox === undefined ? {} : { sandbox }) as Settings;

describe("sandbox setup (spec 0031 AC-1, AC-3)", () => {
	test("on by default on macOS, with the project, temp and extra paths writable", () => {
		const setup = sandboxSetup(
			settings({ allowWrite: ["~/.npm"] }),
			"/proj",
			probe(),
		);
		expect(setup.kind).toBe("on");
		const profile = setup.kind === "on" ? (setup.prefix[2] ?? "") : "";
		expect(profile).toContain('(subpath "/proj")');
		expect(profile).toContain('(subpath "/private/var/folders/x/T")');
		expect(profile).toContain('(subpath "/Users/me/.npm")');
		expect(profile).toContain("(deny network*)");
	});

	test("off when disabled; network on when allowed", () => {
		expect(sandboxSetup(settings({ enabled: false }), "/p", probe())).toEqual({
			kind: "off",
		});
		const setup = sandboxSetup(settings({ network: true }), "/p", probe());
		expect(setup.kind === "on" && setup.prefix[2]).not.toContain("network");
	});

	test("linux uses bwrap from PATH, or warns when it is missing", () => {
		const on = sandboxSetup(settings(), "/p", probe({ platform: "linux" }));
		expect(on.kind === "on" && on.prefix[0]).toBe("/usr/bin/bwrap");
		const missing = sandboxSetup(
			settings(),
			"/p",
			probe({ platform: "linux", exists: () => false }),
		);
		expect(missing.kind).toBe("unavailable");
		expect(missing.kind === "unavailable" && missing.notice).toContain(
			"bubblewrap",
		);
	});

	test("onPath walks PATH", () => {
		expect(onPath("bwrap", "/a:/b", (p) => p === "/b/bwrap")).toBe("/b/bwrap");
		expect(onPath("bwrap", undefined, () => true)).toBeUndefined();
	});
});
