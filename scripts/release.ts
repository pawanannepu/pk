// Release helpers for .github/workflows/release.yml (spec 0028 AC-4):
//   bun run scripts/release.ts verify-tag <tag>          tag must be v<package.json version>
//   bun run scripts/release.ts checksums <file>...       prints SHA256SUMS
//   bun run scripts/release.ts notes <version>           prints the CHANGELOG section
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SEMVER =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** Why `tag` cannot release `version`, or undefined when it can. Pure. */
export function checkTag(tag: string, version: string): string | undefined {
	if (!SEMVER.test(version)) {
		return `package.json version "${version}" is not semver`;
	}
	if (!tag.startsWith("v")) return `tag "${tag}" must start with v`;
	if (!SEMVER.test(tag.slice(1))) return `tag "${tag}" is not v plus semver`;
	if (tag.slice(1) !== version) {
		return `tag "${tag}" does not match package.json version "${version}"`;
	}
	return undefined;
}

/** `SHA256SUMS` text: `<sha256>  <name>` lines sorted by name. Pure. */
export function checksumsFile(
	entries: readonly { readonly name: string; readonly sha256: string }[],
): string {
	return [...entries]
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
		.map((e) => `${e.sha256}  ${e.name}\n`)
		.join("");
}

const escapeRegex = (text: string): string =>
	text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of the `## [version]` section of a Keep a Changelog file, or undefined. Pure. */
export function releaseNotes(
	changelog: string,
	version: string,
): string | undefined {
	const lines = changelog.split("\n");
	const head = new RegExp(`^## \\[${escapeRegex(version)}\\]`);
	const start = lines.findIndex((line) => head.test(line));
	if (start < 0) return undefined;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex(
		(line) => /^## /.test(line) || /^\[.+\]: /.test(line),
	);
	const body = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
	return body === "" ? undefined : `${body}\n`;
}

async function packageVersion(): Promise<string> {
	const raw: unknown = JSON.parse(
		await readFile(join(ROOT, "package.json"), "utf8"),
	);
	if (
		typeof raw === "object" &&
		raw !== null &&
		"version" in raw &&
		typeof raw.version === "string"
	) {
		return raw.version;
	}
	throw new Error("package.json has no version");
}

async function main(argv: readonly string[]): Promise<number> {
	const [command, ...rest] = argv;
	switch (command) {
		case "verify-tag": {
			const problem = checkTag(rest[0] ?? "", await packageVersion());
			if (problem !== undefined) {
				console.error(problem);
				return 1;
			}
			console.log(`ok ${rest[0]}`);
			return 0;
		}
		case "checksums": {
			const entries = await Promise.all(
				rest.map(async (file) => ({
					name: basename(file),
					sha256: createHash("sha256")
						.update(await readFile(file))
						.digest("hex"),
				})),
			);
			process.stdout.write(checksumsFile(entries));
			return 0;
		}
		case "notes": {
			const version = (rest[0] ?? "").replace(/^v/, "");
			const notes = releaseNotes(
				await readFile(join(ROOT, "CHANGELOG.md"), "utf8"),
				version,
			);
			if (notes === undefined) {
				console.error(`CHANGELOG.md has no "## [${version}]" section`);
				return 1;
			}
			process.stdout.write(notes);
			return 0;
		}
		default:
			console.error(
				"usage: release.ts verify-tag <tag> | checksums <file>... | notes <version>",
			);
			return 2;
	}
}

if (import.meta.main) {
	process.exit(await main(process.argv.slice(2)));
}
