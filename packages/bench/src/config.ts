import { readFile } from "node:fs/promises";
import { ModelRefInput, ProviderSettings } from "@pk/schema";
import { z } from "zod";
import { BenchError } from "./errors.ts";

/** A bench configuration file (spec 0026 AC-2). */
export const BenchConfig = z.strictObject({
	name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
	model: z.string(),
	providers: z.record(z.string(), ProviderSettings).optional(),
	promptVersion: z.number().int().positive().optional(),
	/** Environment variables passed through to pk, like API key names. */
	env: z.array(z.string().regex(/^[A-Z_][A-Z0-9_]*$/)).optional(),
});
/** A bench configuration. */
export type BenchConfig = z.infer<typeof BenchConfig>;

/** A `PK_` free settings object for the run's home (spec 0026 AC-3). Pure. */
export function runSettings(config: BenchConfig): Record<string, unknown> {
	return {
		model: { main: config.model },
		...(config.providers === undefined ? {} : { providers: config.providers }),
	};
}

/** Reads and checks a configuration file. Throws with the file name on a bad file. */
export async function loadConfig(path: string): Promise<BenchConfig> {
	const raw: unknown = JSON.parse(await readFile(path, "utf8"));
	const parsed = BenchConfig.safeParse(raw);
	if (!parsed.success) {
		throw new BenchError(
			`${path}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
		);
	}
	const model = ModelRefInput.safeParse(parsed.data.model);
	if (!model.success)
		throw new BenchError(`${path}: model: ${model.error.issues[0]?.message}`);
	return parsed.data;
}

const BASE_ENV = ["PATH", "HOME", "TERM", "LANG"] as const;

/** The environment pk runs with: a few basics, the named variables, the home and the prompt version. Pure. */
export function runEnv(
	config: BenchConfig,
	from: Readonly<Record<string, string | undefined>>,
	pkHome: string,
): Record<string, string> {
	const names = [...BASE_ENV, ...(config.env ?? [])];
	const passed = Object.fromEntries(
		names.flatMap((name) => {
			const value = from[name];
			return value === undefined ? [] : [[name, value]];
		}),
	);
	return {
		...passed,
		PK_HOME: pkHome,
		...(config.promptVersion === undefined
			? {}
			: { PK_PROMPT_VERSION: String(config.promptVersion) }),
	};
}
