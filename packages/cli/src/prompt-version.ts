import {
	AgentError,
	isPromptVersion,
	LATEST_PROMPT_VERSION,
	SYSTEM_PROMPTS,
} from "@pk/agent";

/**
 * The system prompt version from `PK_PROMPT_VERSION` (spec 0016 AC-5): the latest when unset or
 * empty. Anything that is not a known version throws `agent.unknown_prompt_version`. Pure.
 */
export function promptVersionFrom(value: string | undefined): number {
	if (value === undefined || value.trim() === "") return LATEST_PROMPT_VERSION;
	const version = /^\d+$/.test(value.trim())
		? Number(value.trim())
		: Number.NaN;
	if (!isPromptVersion(version)) {
		throw new AgentError(
			"agent.unknown_prompt_version",
			`unknown prompt version ${value}; known: ${Object.keys(SYSTEM_PROMPTS).join(", ")}.`,
		);
	}
	return version;
}
