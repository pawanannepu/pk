import { describe, expect, test } from "bun:test";
import { Settings } from "@pk/schema";
import { keyEnvNames, scrubEnv } from "./command-env.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";

describe("command env (spec 0008 AC-7)", () => {
	test("key variables come from settings and built in providers", () => {
		const settings = Settings.parse({
			providers: {
				groq: { api: "openai_chat", apiKey: { env: "GROQ_API_KEY" } },
				local: { api: "openai_chat", baseURL: "http://localhost:11434/v1" },
			},
		});
		expect(keyEnvNames(settings, BUILTIN_PROVIDERS)).toEqual([
			"ANTHROPIC_API_KEY",
			"OPENAI_API_KEY",
			"GEMINI_API_KEY",
			"XAI_API_KEY",
			"MISTRAL_API_KEY",
			"DEEPSEEK_API_KEY",
			"OPENROUTER_API_KEY",
			"GROQ_API_KEY",
			"TOGETHER_API_KEY",
		]);
	});

	test("scrubbing drops key variables, pk private ones and unset values", () => {
		expect(
			scrubEnv(
				{
					PATH: "/bin",
					OPENAI_API_KEY: "sk-x",
					PK_FAKE_SCRIPT: "/s.json",
					GITHUB_TOKEN: "kept",
					EMPTY: undefined,
				},
				["OPENAI_API_KEY"],
			),
		).toEqual({ PATH: "/bin", GITHUB_TOKEN: "kept" });
	});
});
