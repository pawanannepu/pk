/**
 * Writes the published JSON Schemas: settings (spec 0002, AC-15) and the headless result (spec 0025).
 *
 *   bun run schemas           regenerate the files in schemas/
 *   bun run schemas --check   fail (exit 1) when a committed file is stale; part of `bun run check`
 *
 * Each file is generated from its Zod schema, tab indented with a trailing newline, and kept out of
 * Biome so formatting never changes it.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { atomicWriteFile } from "@pk/env";
import { headlessResultJsonSchema, settingsJsonSchema } from "@pk/schema";

const ROOT = join(import.meta.dir, "..");

const FILES = [
	{
		name: "settings.schema.json",
		schema: settingsJsonSchema,
		from: "Settings",
	},
	{
		name: "headless-result.schema.json",
		schema: headlessResultJsonSchema,
		from: "HeadlessResult",
	},
] as const;

const { values } = parseArgs({
	args: Bun.argv.slice(2),
	options: { check: { type: "boolean", default: false } },
});

let stale = false;
for (const file of FILES) {
	const target = join(ROOT, "schemas", file.name);
	const expected = `${JSON.stringify(file.schema(), null, "\t")}\n`;
	if (values.check) {
		const committed = await readFile(target, "utf8").catch(() => undefined);
		if (committed !== expected) {
			stale = true;
			console.error(
				`${committed === undefined ? "missing" : "stale"}: schemas/${file.name} does not match the ${file.from} schema. Run \`bun run schemas\` and commit the result.`,
			);
		} else {
			console.log(`schemas/${file.name} is up to date.`);
		}
	} else {
		await atomicWriteFile(target, expected);
		console.log(`wrote schemas/${file.name}`);
	}
}
if (stale) process.exit(1);
