import { z } from "zod";
import { ToolError } from "./errors.ts";
import { defineTool, type Tool } from "./tool.ts";

/** Where a note lives: this project only, or every project of this user. */
export type MemoryScope = "project" | "user";

/** A note's name, description and when it last changed: what the index shows. */
export interface MemoryHeader {
	/** Short kebab case slug, unique within its scope. */
	readonly name: string;
	readonly description: string;
	readonly scope: MemoryScope;
	/** ISO time. */
	readonly updatedAt: string;
}

/** A whole note. */
export interface MemoryNote extends MemoryHeader {
	readonly body: string;
}

/**
 * The long term memory port (built by `cli` on files in pk's state and config folders). Notes are
 * plain markdown files the user can read and edit.
 */
export interface MemoryStore {
	list(): Promise<readonly MemoryHeader[]>;
	read(name: string): Promise<MemoryNote | undefined>;
	save(note: Omit<MemoryNote, "updatedAt">): Promise<void>;
	/** True when a note was removed. */
	forget(name: string): Promise<boolean>;
}

/** A note name: lowercase words joined by dashes. */
export const MEMORY_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The longest note body. */
export const MEMORY_MAX_CHARS = 8_000;

const Name = z
	.string()
	.regex(
		MEMORY_NAME,
		"use lowercase words joined by dashes, like test-command",
	);

/** A note file's front matter. */
const Front = z.object({
	name: z.string().regex(MEMORY_NAME),
	description: z.string().min(1),
	updatedAt: z.string().min(1),
});

/** A note as file text. Pure. */
export function noteText(note: MemoryNote): string {
	const line = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
	return [
		"---",
		`name: ${line(note.name)}`,
		`description: ${line(note.description)}`,
		`updatedAt: ${note.updatedAt}`,
		"---",
		"",
		note.body.trim(),
		"",
	].join("\n");
}

/** Parses a note file, or `undefined` when its front matter is missing or bad. Pure. */
export function parseNote(
	text: string,
	scope: MemoryScope,
): MemoryNote | undefined {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
	if (match === null) return undefined;
	const fields: Record<string, string> = {};
	for (const raw of (match[1] ?? "").split(/\r?\n/)) {
		const colon = raw.indexOf(":");
		if (colon <= 0) continue;
		fields[raw.slice(0, colon).trim()] = raw.slice(colon + 1).trim();
	}
	const front = Front.safeParse(fields);
	if (!front.success) return undefined;
	return { ...front.data, scope, body: (match[2] ?? "").trim() };
}

/** The `memory` tool input. */
export const MemoryInput = z.discriminatedUnion("action", [
	z.object({ action: z.literal("list") }),
	z.object({ action: z.literal("read"), name: Name }),
	z.object({
		action: z.literal("save"),
		name: Name.describe(
			"Short slug; saving an existing name replaces that note.",
		),
		description: z
			.string()
			.min(1)
			.max(200)
			.describe(
				"One line that says when the note is useful; it goes in the index.",
			),
		content: z
			.string()
			.min(1)
			.max(MEMORY_MAX_CHARS)
			.describe("The note, in markdown."),
		scope: z
			.enum(["project", "user"])
			.default("project")
			.describe(
				"project: this project only (default). user: the user's preferences for every project.",
			),
	}),
	z.object({ action: z.literal("forget"), name: Name }),
]);
/** The `memory` tool input. */
export type MemoryInput = z.infer<typeof MemoryInput>;

/**
 * `memory`: long term memory across sessions. Kind `read`: it changes nothing in the project, only
 * pk's own notes, so it runs in every mode, like `todo_write`.
 */
export function memoryTool(store: MemoryStore): Tool {
	return defineTool<MemoryInput>({
		name: "memory",
		kind: "read",
		description:
			"Long-term memory that survives across sessions. list: names and descriptions of every note. read: one note in full. save: create or replace a note (keep each note to one fact or topic). forget: delete a note that is wrong or stale. Save only durable facts that are not in the code: preferences, decisions and their reasons, gotchas.",
		input: MemoryInput,
		async run(input) {
			switch (input.action) {
				case "list": {
					const notes = await store.list();
					const text =
						notes.length === 0
							? "No notes saved yet."
							: notes
									.map(
										(n) =>
											`${n.name} (${n.scope}, ${n.updatedAt.slice(0, 10)}): ${n.description}`,
									)
									.join("\n");
					return { content: [{ type: "text", text }], isError: false };
				}
				case "read": {
					const note = await store.read(input.name);
					if (note === undefined) {
						throw new ToolError(
							"tool.memory_missing",
							`No note named ${input.name}. Use action list to see the notes.`,
						);
					}
					return {
						content: [
							{
								type: "text",
								text: `# ${note.name} (${note.scope}, updated ${note.updatedAt.slice(0, 10)})\n${note.description}\n\n${note.body}`,
							},
						],
						isError: false,
					};
				}
				case "save":
					await store.save({
						name: input.name,
						description: input.description,
						scope: input.scope,
						body: input.content,
					});
					return {
						content: [
							{
								type: "text",
								text: `Saved note ${input.name} (${input.scope}).`,
							},
						],
						isError: false,
					};
				case "forget": {
					const gone = await store.forget(input.name);
					return {
						content: [
							{
								type: "text",
								text: gone
									? `Forgot note ${input.name}.`
									: `No note named ${input.name}.`,
							},
						],
						isError: false,
					};
				}
				default: {
					const unreachable: never = input;
					return unreachable;
				}
			}
		},
	});
}
