import type { ProviderSettings, Settings } from "@pk/schema";

/** Variables pk itself reads that a command must never see, beyond provider key variables. */
const PK_PRIVATE_ENV: readonly string[] = ["PK_FAKE_SCRIPT"];

/**
 * Every environment variable pk reads an API key from: the `{ env }` key sources of the settings
 * providers and of the built in providers (spec 0008 AC-7). Pure.
 */
export function keyEnvNames(
	settings: Settings,
	builtin: Readonly<Record<string, ProviderSettings>>,
): readonly string[] {
	const entries = [
		...Object.values(builtin),
		...Object.values(settings.providers ?? {}),
	];
	const names = entries.flatMap((entry) =>
		entry.apiKey !== undefined && "env" in entry.apiKey
			? [entry.apiKey.env]
			: [],
	);
	return [...new Set(names)];
}

/** A copy of `env` without `remove` and without unset values, for child processes. Pure. */
export function scrubEnv(
	env: Readonly<Record<string, string | undefined>>,
	remove: readonly string[],
): Readonly<Record<string, string>> {
	const drop = new Set([...remove, ...PK_PRIVATE_ENV]);
	return Object.fromEntries(
		Object.entries(env).flatMap(([name, value]) =>
			value === undefined || drop.has(name) ? [] : [[name, value]],
		),
	);
}
