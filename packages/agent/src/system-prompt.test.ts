import { describe, expect, test } from "bun:test";
import { isPkError } from "@pk/env";
import {
	isPromptVersion,
	LATEST_PROMPT_VERSION,
	placeholderSystemPrompt,
	systemPrompt,
	TOOL_NOTES,
} from "./system-prompt.ts";
import { startSession, textStep } from "./test-support.ts";

const input = {
	projectRoot: "/p",
	today: "2026-12-08",
	toolNames: Object.keys(TOOL_NOTES),
};

describe("prompt versions (spec 0016 AC-1)", () => {
	test("1 is the placeholder unchanged; 2 is the latest", () => {
		expect(systemPrompt(1, input)).toBe(placeholderSystemPrompt(input));
		expect(LATEST_PROMPT_VERSION).toBe(2);
		expect(isPromptVersion(2)).toBe(true);
		expect(isPromptVersion(9)).toBe(false);
	});
	test("an unknown version throws agent.unknown_prompt_version", () => {
		let thrown: unknown;
		try {
			systemPrompt(9, input);
		} catch (error) {
			thrown = error;
		}
		expect(isPkError(thrown) && thrown.code).toBe(
			"agent.unknown_prompt_version",
		);
	});
});

describe("version 2 (spec 0016 AC-2 to AC-4)", () => {
	const text = systemPrompt(2, input);
	test("parts in order", () => {
		const at = (s: string) => text.indexOf(s);
		expect(at("You are pk")).toBe(0);
		expect(at("# How to work")).toBeLessThan(at("# Tools"));
		expect(at("# Tools")).toBeLessThan(at("# Safety"));
		expect(at("# Safety")).toBeLessThan(at("# Reporting"));
	});
	test("the rules are stated", () => {
		for (const phrase of [
			"Look before you act",
			"smallest change",
			"Check your work by running it",
			"Never claim something works",
			"Never commit, push, tag, publish or deploy",
			"Never read, print, copy or send secrets",
			"A denied tool call is the user's decision",
			"what changed (with file paths) and how you checked it",
		])
			expect(text).toContain(phrase);
	});
	test("tool notes follow the session's tools only", () => {
		const few = systemPrompt(2, { ...input, toolNames: ["read_file", "bash"] });
		expect(few).toContain("read_file: read a file");
		expect(few).toContain("bash: run commands");
		expect(few).not.toContain("edit_file:");
		expect(few).not.toContain("todo_write");
		expect(systemPrompt(2, { ...input, toolNames: [] })).not.toContain(
			"# Tools",
		);
	});
	test("no provider specific markup", () => {
		expect(text).not.toMatch(/<\/?[a-z_]+>/);
	});
});

test("the context report names the version (spec 0016 AC-6)", () => {
	const h = startSession([textStep("ok")]);
	const rows = h.session.contextReport().rows.map((r) => r.label);
	expect(rows[0]).toBe("system prompt (v2)");
});
