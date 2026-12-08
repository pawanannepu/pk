import { describe, expect, test } from "bun:test";
import { builtinCommands, todoLines } from "./builtins.ts";
import {
	buildRegistry,
	helpLine,
	parseCommandLine,
	type Registry,
	type SlashCommand,
	suggest,
} from "./registry.ts";

const cmd = (
	name: string,
	extra: Partial<SlashCommand> = {},
): SlashCommand => ({
	name,
	description: `${name} things`,
	run() {},
	...extra,
});

describe("parseCommandLine", () => {
	test.each([
		["/help", { name: "help", args: "" }],
		["  /Mode plan ", { name: "mode", args: "plan" }],
		["/review src/a.ts\nmore", { name: "review", args: "src/a.ts\nmore" }],
		["/ns:cmd x", { name: "ns:cmd", args: "x" }],
	])("%p is a command", (text, expected) => {
		expect(parseCommandLine(text)).toEqual(expected);
	});
	test.each(["hello", "/", "/ help", "/usr/bin/env", "path /help", "/1abc"])(
		"%p is a prompt",
		(text) => {
			expect(parseCommandLine(text)).toBeUndefined();
		},
	);
});

describe("buildRegistry", () => {
	test("drops a later command whose name or alias is taken, with a warning", () => {
		const registry = buildRegistry(
			[
				cmd("help", { source: "builtin" }),
				cmd("exit", { aliases: ["quit"], source: "builtin" }),
			],
			[cmd("quit", { source: "user" }), cmd("deploy", { source: "user" })],
		);
		expect(registry.commands.map((c) => c.name)).toEqual([
			"deploy",
			"exit",
			"help",
		]);
		expect(registry.byName.get("quit")?.name).toBe("exit");
		expect(registry.warnings).toEqual([
			"The command /quit was skipped: /quit is already a built in command.",
		]);
	});
});

describe("suggest", () => {
	const registry = buildRegistry([
		cmd("help"),
		cmd("clear", { description: "start a fresh conversation" }),
		cmd("context", { description: "show what fills the context window" }),
		cmd("exit", { aliases: ["quit"] }),
	]);
	test("all commands for a bare slash", () => {
		expect(suggest(registry, "/").map((c) => c.name)).toEqual([
			"clear",
			"context",
			"exit",
			"help",
		]);
	});
	test("prefix matches first, then description matches", () => {
		expect(suggest(registry, "/c").map((c) => c.name)).toEqual([
			"clear",
			"context",
		]);
		expect(suggest(registry, "/q").map((c) => c.name)).toEqual(["exit"]);
		expect(suggest(registry, "/fresh").map((c) => c.name)).toEqual(["clear"]);
	});
	test("nothing once there is a space or no slash", () => {
		expect(suggest(registry, "/help ")).toEqual([]);
		expect(suggest(registry, "help")).toEqual([]);
	});
});

test("helpLine pads the name and marks custom commands", () => {
	expect(helpLine(cmd("mode", { args: "[mode]" }), 12)).toBe(
		"/mode [mode]  mode things",
	);
	expect(helpLine(cmd("deploy", { source: "project" }), 8)).toBe(
		"/deploy   deploy things (project)",
	);
});

test("todoLines marks each status", () => {
	expect(todoLines([])).toEqual(["No to do list yet."]);
	expect(
		todoLines([
			{ content: "a", status: "done" },
			{ content: "b", status: "in_progress" },
			{ content: "c", status: "pending" },
		]),
	).toEqual(["[x] a", "[>] b", "[ ] c"]);
});

test("the built ins have unique names", () => {
	let registry: Registry = buildRegistry([]);
	registry = buildRegistry(builtinCommands(() => registry));
	expect(registry.warnings).toEqual([]);
	expect(registry.commands.map((c) => c.name)).toEqual([
		"clear",
		"compact",
		"context",
		"exit",
		"help",
		"mode",
		"todos",
		"undo",
	]);
});
