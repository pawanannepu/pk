import { delimiter, join } from "node:path";
import type { Settings } from "@pk/schema";
import {
	expandHome,
	SANDBOX_EXEC,
	type SandboxPolicy,
	sandboxPrefix,
	tempPaths,
} from "@pk/tools";

/** What the sandbox setup reads from the machine, passed in so tests stay offline. */
export interface SandboxProbe {
	readonly platform: string;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly home: string;
	readonly exists: (path: string) => boolean;
	/** The real path, or undefined when the path does not exist. */
	readonly realpath: (path: string) => string | undefined;
}

/** The sandbox for this session: a prefix for the bash tool, or a notice why there is none (spec 0031). */
export type SandboxSetup =
	| { readonly kind: "on"; readonly prefix: readonly string[] }
	| { readonly kind: "off" }
	| { readonly kind: "unavailable"; readonly notice: string };

/** Finds `name` on `PATH`. Pure apart from `exists`. */
export function onPath(
	name: string,
	path: string | undefined,
	exists: (p: string) => boolean,
): string | undefined {
	for (const dir of (path ?? "").split(delimiter)) {
		if (dir === "") continue;
		const full = join(dir, name);
		if (exists(full)) return full;
	}
	return undefined;
}

/** The sandbox from settings and the machine (spec 0031 AC-1, AC-3). */
export function sandboxSetup(
	settings: Settings,
	projectRoot: string,
	probe: SandboxProbe,
): SandboxSetup {
	if (settings.sandbox?.enabled === false) return { kind: "off" };
	const platform =
		probe.platform === "darwin" || probe.platform === "linux"
			? probe.platform
			: undefined;
	if (platform === undefined) {
		return {
			kind: "unavailable",
			notice: `No command sandbox on ${probe.platform}; commands run unsandboxed.`,
		};
	}
	const bwrap =
		platform === "linux"
			? onPath("bwrap", probe.env.PATH, probe.exists)
			: undefined;
	if (platform === "darwin" && !probe.exists(SANDBOX_EXEC)) {
		return {
			kind: "unavailable",
			notice: `${SANDBOX_EXEC} is missing; commands run unsandboxed.`,
		};
	}
	if (platform === "linux" && bwrap === undefined) {
		return {
			kind: "unavailable",
			notice:
				"bwrap (bubblewrap) is not installed, so commands run unsandboxed. Install it (for example apt install bubblewrap) to turn the sandbox on, or set sandbox.enabled to false to hide this notice.",
		};
	}
	const wanted = [
		projectRoot,
		...tempPaths(platform, probe.env.TMPDIR),
		...(settings.sandbox?.allowWrite ?? []).map((p) =>
			expandHome(p, probe.home),
		),
	];
	const writable = [
		...new Set(
			wanted.flatMap((p) => {
				const real = probe.realpath(p);
				return real === undefined ? [] : [real.replace(/\/+$/, "") || "/"];
			}),
		),
	];
	const policy: SandboxPolicy = {
		platform,
		writable,
		network: settings.sandbox?.network === true,
		...(bwrap === undefined ? {} : { bwrap }),
	};
	return { kind: "on", prefix: sandboxPrefix(policy) };
}
