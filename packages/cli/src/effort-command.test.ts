import { describe, expect, test } from "bun:test";
import { resolveEffort } from "@pk/provider";
import type { EffortLevel } from "@pk/schema";
import type {
	CommandContext,
	EffortBarInput,
	EffortBarResult,
	EffortBarSupport,
	TuiSession,
} from "@pk/tui";
import {
	effortCommand,
	parseEffortArgs,
	saveEffortChoice,
	withEffortChoice,
} from "./effort-command.ts";

const OPUS = { provider: "anthropic", model: "claude-opus-5-5" };
const KEY = "anthropic/claude-opus-5-5";

describe("parseEffortArgs (spec 0045 AC-12)", () => {
	test("bar, set, session, default and errors", () => {
		expect(parseEffortArgs("")).toEqual({ kind: "bar" });
		expect(parseEffortArgs("high")).toEqual({
			kind: "set",
			level: "high",
			scope: "saved",
		});
		expect(parseEffortArgs("max session")).toEqual({
			kind: "set",
			level: "max",
			scope: "session",
		});
		expect(parseEffortArgs("default")).toEqual({ kind: "default" });
		expect(parseEffortArgs("bogus").kind).toBe("error");
		expect(parseEffortArgs("high forever").kind).toBe("error");
		expect(parseEffortArgs("high session x").kind).toBe("error");
		expect(parseEffortArgs("default session").kind).toBe("error");
	});
});

describe("withEffortChoice (spec 0045 AC-10)", () => {
	test("sets one model's level and keeps every other key", () => {
		expect(
			withEffortChoice(
				{ model: { main: KEY }, effort: { "a/b": "low" } },
				OPUS,
				"high",
			),
		).toEqual({
			model: { main: KEY },
			effort: { "a/b": "low", [KEY]: "high" },
		});
	});
	test("removing the last level drops the effort key", () => {
		expect(
			withEffortChoice({ x: 1, effort: { [KEY]: "high" } }, OPUS, undefined),
		).toEqual({ x: 1 });
	});
	test("a file that is not an object is left alone", async () => {
		expect(withEffortChoice([], OPUS, "low")).toBeUndefined();
		const writes: string[] = [];
		expect(
			await saveEffortChoice("/f", OPUS, "low", {
				read: async () => "{ not json",
				write: async (_p, t) => {
					writes.push(t);
				},
			}),
		).toBe("unparsable");
		expect(writes).toEqual([]);
	});
});

function harness(options: {
	support?: EffortBarSupport;
	bar?: EffortBarResult;
	file?: string;
}) {
	const notices: string[] = [];
	const written: string[] = [];
	const bars: EffortBarInput[] = [];
	const calls: Array<[EffortLevel | undefined, string]> = [];
	let picked: EffortLevel | undefined;
	const session: TuiSession = {
		events: { [Symbol.asyncIterator]: async function* () {} },
		submit: () => {},
		respond: () => {},
		interrupt: () => {},
		setMode: () => {},
		mode: "normal",
		models: { main: OPUS },
		setEffort: (level, scope) => {
			calls.push([level, scope]);
			picked = level;
			return true;
		},
		get effort() {
			const level = resolveEffort(picked, options.support).level;
			return {
				...(level === undefined ? {} : { level }),
				...(options.support === undefined ? {} : { support: options.support }),
			};
		},
	};
	const ctx: CommandContext = {
		print: () => {},
		notice: (level, text) => notices.push(`${level}: ${text}`),
		submit: () => {},
		quit: () => {},
		pick: async () => undefined,
		secret: async () => undefined,
		ask: async () => undefined,
		effort: async (input) => {
			bars.push(input);
			return options.bar;
		},
		running: () => false,
		session,
		info: {
			version: "0",
			projectRoot: "/p",
			home: "/h",
			model: OPUS,
			mode: "normal",
			skipAllAvailable: false,
		},
	};
	const command = effortCommand({
		choiceFile: "/p/.pk/settings.local.json",
		savedFor: "this project",
		files: {
			read: async () => options.file,
			write: async (_p, text) => {
				written.push(text);
			},
		},
	});
	return { ctx, command, notices, written, bars, calls };
}

const ALL: EffortBarSupport = {
	levels: ["low", "medium", "high", "xhigh", "max"],
	default: "medium",
};
const NO_XHIGH: EffortBarSupport = {
	levels: ["low", "medium", "high", "max"],
	default: "high",
};

describe("/effort (spec 0045)", () => {
	test("the bar's Enter applies and saves the level (AC-10)", async () => {
		const h = harness({ support: ALL, bar: { level: "high", scope: "saved" } });
		await h.command.run("", h.ctx);
		expect(h.bars[0]).toEqual({ ref: KEY, support: ALL });
		expect(h.calls).toEqual([["high", "saved"]]);
		expect(JSON.parse(h.written[0] ?? "{}")).toEqual({
			effort: { [KEY]: "high" },
		});
		expect(h.notices).toEqual([
			`info: Effort for ${KEY} is now high (saved for this project).`,
		]);
	});

	test("Esc changes nothing", async () => {
		const h = harness({ support: ALL });
		await h.command.run("", h.ctx);
		expect(h.calls).toEqual([]);
		expect(h.written).toEqual([]);
		expect(h.notices).toEqual([]);
	});

	test("/effort <level> session does not write (AC-12)", async () => {
		const h = harness({ support: ALL });
		await h.command.run("max session", h.ctx);
		expect(h.calls).toEqual([["max", "session"]]);
		expect(h.written).toEqual([]);
		expect(h.notices).toEqual([
			`info: Effort for ${KEY} is now max (this session only).`,
		]);
	});

	test("a clamped level saves what you asked and confirms what is used (AC-8, AC-12)", async () => {
		const h = harness({ support: NO_XHIGH });
		await h.command.run("xhigh", h.ctx);
		expect(JSON.parse(h.written[0] ?? "{}")).toEqual({
			effort: { [KEY]: "xhigh" },
		});
		expect(h.notices[0]).toContain("is now high (saved for this project)");
	});

	test("/effort default removes the saved value (AC-12)", async () => {
		const h = harness({
			support: ALL,
			file: JSON.stringify({ effort: { [KEY]: "high" }, model: { main: KEY } }),
		});
		await h.command.run("default", h.ctx);
		expect(h.calls).toEqual([[undefined, "default"]]);
		expect(JSON.parse(h.written[0] ?? "{}")).toEqual({ model: { main: KEY } });
	});

	test("a bad level warns with the usage (AC-12)", async () => {
		const h = harness({ support: ALL });
		await h.command.run("bogus", h.ctx);
		expect(h.notices[0]).toStartWith('warning: No effort level "bogus".');
		expect(h.calls).toEqual([]);
	});

	test("a model with no support: the dimmed bar, and a warning for a named level (AC-11, AC-12)", async () => {
		const h = harness({});
		await h.command.run("", h.ctx);
		expect(h.bars[0]).toEqual({ ref: KEY });
		await h.command.run("high", h.ctx);
		expect(h.notices).toEqual([
			`warning: ${KEY} doesn't support effort levels. Declare them under models."${KEY}".effort in settings if it does.`,
		]);
		expect(h.calls).toEqual([]);
	});

	test("an unparsable settings file warns and is left alone", async () => {
		const h = harness({ support: ALL, file: "{ nope" });
		await h.command.run("low", h.ctx);
		expect(h.written).toEqual([]);
		expect(h.notices[0]).toStartWith("warning: Effort is now low for");
	});
});
