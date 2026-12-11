import { describe, expect, test } from "bun:test";
import { modelInfo } from "@pk/provider";
import type { ModelRef, ModelRole, Settings } from "@pk/schema";
import type { CommandContext, PickOption, TuiSession } from "@pk/tui";
import {
	type ModelCommandDeps,
	modelCommand,
	modelDetail,
	modelOptions,
	parseModelArgs,
	saveModelChoice,
	withModelChoice,
} from "./model-command.ts";

const OPUS = { provider: "anthropic", model: "claude-opus-5-5" };

describe("parseModelArgs (spec 0020 AC-5)", () => {
	test("no words picks; one word sets main; two set a role", () => {
		expect(parseModelArgs("")).toEqual({ kind: "pick" });
		expect(parseModelArgs("anthropic/claude-opus-5-5")).toEqual({
			kind: "set",
			role: "main",
			ref: OPUS,
		});
		expect(parseModelArgs("summarize openai/gpt-x")).toEqual({
			kind: "set",
			role: "summarize",
			ref: { provider: "openai", model: "gpt-x" },
		});
	});

	test("bad roles, references and extra words are errors with the usage", () => {
		for (const args of ["boss openai/x", "nonsense", "a b c"]) {
			const parsed = parseModelArgs(args);
			expect(parsed.kind).toBe("error");
			if (parsed.kind === "error") expect(parsed.text).toContain("/model");
		}
	});
});

describe("model pick list (AC-5)", () => {
	const settings: Settings = {
		models: { "ollama/qwen": { contextWindow: 32_000 } },
	};
	test("current first, then the live models, then settings entries, no repeats", () => {
		const options = modelOptions(
			OPUS,
			settings,
			[
				{ ref: OPUS },
				{ ref: { provider: "anthropic", model: "claude-sonnet-5-5" } },
			],
			(ref) => modelInfo(ref, settings.models),
		);
		expect(options.map((o) => o.label)).toEqual([
			"anthropic/claude-opus-5-5",
			"anthropic/claude-sonnet-5-5",
			"ollama/qwen",
		]);
		expect(options[0]?.label).toBe("anthropic/claude-opus-5-5");
		expect(options.filter((o) => o.label === OPUS.model).length).toBe(0);
		expect(
			options.filter((o) => o.label === "anthropic/claude-opus-5-5").length,
		).toBe(1);
		expect(options.at(-1)?.label).toBe("ollama/qwen");
		expect(options.at(-1)?.detail).toBe("32k · $0.00 / $0.00 per M");
		expect(options[0]?.detail).toBe("1M · $4 / $20 per M");
		const none = modelOptions(
			{ provider: "openai", model: "x" },
			{},
			[],
			(ref) => modelInfo(ref),
		);
		expect(none.map((o) => o.label)).toEqual(["openai/x"]);
		expect(none[0]?.detail).toBe("context unknown · price unknown");
	});

	test("the detail marks models without tools", () => {
		expect(
			modelDetail({
				...modelInfo({ provider: "x", model: "y" }),
				tools: false,
			}),
		).toBe("context unknown · price unknown · no tools");
	});
});

describe("saving the choice (AC-7)", () => {
	test("keeps other keys and replaces only the role", () => {
		expect(
			withModelChoice(
				{ permissions: { mode: "plan" }, model: { summarize: "a/b" } },
				"main",
				OPUS,
			),
		).toEqual({
			permissions: { mode: "plan" },
			model: { summarize: "a/b", main: "anthropic/claude-opus-5-5" },
		});
		expect(withModelChoice([], "main", OPUS)).toBeUndefined();
	});

	test("writes a new file, and leaves an unparsable one alone", async () => {
		const written: Record<string, string> = {};
		const files = (text: string | undefined) => ({
			read: async () => text,
			write: async (path: string, data: string) => {
				written[path] = data;
			},
		});
		expect(
			await saveModelChoice("/p/a.json", "main", OPUS, files(undefined)),
		).toBe("saved");
		expect(JSON.parse(written["/p/a.json"] ?? "")).toEqual({
			model: { main: "anthropic/claude-opus-5-5" },
		});
		expect(
			await saveModelChoice("/p/b.json", "main", OPUS, files("{ oops")),
		).toBe("unparsable");
		expect(written["/p/b.json"]).toBeUndefined();
	});
});

describe("/model (AC-5, AC-6, AC-7)", () => {
	const setup = (options: {
		pickAnswers?: readonly unknown[];
		running?: boolean;
		file?: string;
	}) => {
		const notices: string[] = [];
		const titles: string[] = [];
		const switches: [ModelRole, ModelRef][] = [];
		const written: string[] = [];
		const answers = [...(options.pickAnswers ?? [])];
		let main: ModelRef = { provider: "fake", model: "fake" };
		const session: TuiSession = {
			events: (async function* () {})(),
			submit: () => {},
			respond: () => {},
			interrupt: () => {},
			setMode: () => {},
			mode: "normal",
			setModel: (role, ref) => {
				switches.push([role, ref]);
				if (role === "main") main = ref;
				return true;
			},
			get models() {
				return { main };
			},
		};
		const ctx: CommandContext = {
			print: () => {},
			notice: (level, text) => notices.push(`${level}: ${text}`),
			submit: () => {},
			quit: () => {},
			pick: async <T>(title: string, _choices: readonly PickOption<T>[]) => {
				titles.push(title);
				return answers.shift() as T | undefined;
			},
			secret: async () => undefined,
			ask: async () => undefined,
			effort: async () => undefined,
			running: () => options.running === true,
			session,
			info: {
				version: "0",
				projectRoot: "/p",
				home: "/h",
				model: main,
				mode: "normal",
				skipAllAvailable: false,
			},
		};
		const deps: ModelCommandDeps = {
			settings: { models: { "ollama/chat": { tools: false } } },
			choiceFile: "/p/.pk/settings.local.json",
			savedFor: "this project",
			files: {
				read: async () => options.file,
				write: async (_path, text) => {
					written.push(text);
				},
			},
			usable: () => true,
			providers: ["anthropic"],
			directory: { list: async () => ({ models: [{ ref: OPUS }] }) },
			infoFor: (ref) => modelInfo(ref, { "ollama/chat": { tools: false } }),
		};
		return { ctx, deps, notices, titles, switches, written };
	};

	test("naming a model switches and saves it", async () => {
		const t = setup({});
		await modelCommand(t.deps).run("anthropic/claude-opus-5-5", t.ctx);
		expect(t.switches).toEqual([["main", OPUS]]);
		expect(t.notices).toEqual([
			"info: Main model is now anthropic/claude-opus-5-5 (saved for this project).",
		]);
		expect(JSON.parse(t.written[0] ?? "")).toEqual({
			model: { main: "anthropic/claude-opus-5-5" },
		});
	});

	test("the pick list chooses the main model", async () => {
		const t = setup({ pickAnswers: [OPUS] });
		await modelCommand(t.deps).run("", t.ctx);
		expect(t.titles).toEqual(["Main model · 1 available · type to filter"]);
		expect(t.switches).toEqual([["main", OPUS]]);
	});

	test("a model without tools asks first; keeping the current one changes nothing", async () => {
		const keep = setup({ pickAnswers: [false] });
		await modelCommand(keep.deps).run("ollama/chat", keep.ctx);
		expect(keep.titles).toEqual([
			"ollama/chat cannot call tools; pk can only chat with it.",
		]);
		expect(keep.switches).toEqual([]);
		const go = setup({ pickAnswers: [true] });
		await modelCommand(go.deps).run("ollama/chat", go.ctx);
		expect(go.switches).toEqual([
			["main", { provider: "ollama", model: "chat" }],
		]);
	});

	test("roles switch without the tools guard; an unparsable file is not saved", async () => {
		const t = setup({ file: "not json" });
		await modelCommand(t.deps).run("summarize ollama/chat", t.ctx);
		expect(t.titles).toEqual([]);
		expect(t.switches).toEqual([
			["summarize", { provider: "ollama", model: "chat" }],
		]);
		expect(t.notices[0]).toContain("it was not saved");
		expect(t.written).toEqual([]);
	});

	test("refuses while a turn runs, and warns on a bad reference", async () => {
		const busy = setup({ running: true });
		await modelCommand(busy.deps).run("anthropic/claude-opus-5-5", busy.ctx);
		expect(busy.switches).toEqual([]);
		expect(busy.notices[0]).toContain("Wait for the turn to end");
		const bad = setup({});
		await modelCommand(bad.deps).run("nonsense", bad.ctx);
		expect(bad.notices[0]?.startsWith("warning:")).toBe(true);
	});
});
