import { z } from "zod";

/** An ISO 8601 UTC time with milliseconds, like `2026-11-22T10:15:30.123Z`. Always from the injected clock. */
export const Timestamp = z.iso.datetime({ precision: 3 });
/** An ISO 8601 UTC time with milliseconds. */
export type Timestamp = z.infer<typeof Timestamp>;

/** Any JSON value: string, number, boolean, null, array or object, nested to any depth. */
export const JsonValue = z.json();
/** Any JSON value. */
export type JsonValue = z.infer<typeof JsonValue>;

/** A JSON object with string keys, such as a tool call's `input` or a JSON Schema. */
export const JsonObject = z.record(z.string(), JsonValue).readonly();
/** A JSON object with string keys. */
export type JsonObject = z.infer<typeof JsonObject>;

/** The 26 character ULID body in the uppercase Crockford base32 alphabet. */
const ULID_BODY = "[0-9A-HJKMNP-TV-Z]{26}";

function prefixedId(prefix: string) {
	return z
		.string()
		.regex(
			new RegExp(`^${prefix}_${ULID_BODY}$`),
			`must be "${prefix}_" followed by 26 Crockford base32 characters`,
		);
}

/** A session's ID, `ses_` plus a ULID. Branded, so it cannot be passed where another ID is expected. */
export const SessionId = prefixedId("ses").brand<"SessionId">();
/** A session's ID, `ses_` plus a ULID. */
export type SessionId = z.infer<typeof SessionId>;

/** A message's ID, `msg_` plus a ULID. */
export const MessageId = prefixedId("msg").brand<"MessageId">();
/** A message's ID, `msg_` plus a ULID. */
export type MessageId = z.infer<typeof MessageId>;

/** A tool call's ID, `call_` plus a ULID. Minted by pk, never the provider's own ID. */
export const CallId = prefixedId("call").brand<"CallId">();
/** A tool call's ID, `call_` plus a ULID. */
export type CallId = z.infer<typeof CallId>;

/** A permission request's ID, `req_` plus a ULID. */
export const RequestId = prefixedId("req").brand<"RequestId">();
/** A permission request's ID, `req_` plus a ULID. */
export type RequestId = z.infer<typeof RequestId>;

/** A turn's ID, `turn_` plus a ULID. */
export const TurnId = prefixedId("turn").brand<"TurnId">();
/** A turn's ID, `turn_` plus a ULID. */
export type TurnId = z.infer<typeof TurnId>;

/** An agent's ID: `main` for the root agent, or `agent_` plus a ULID for a subagent (#38). */
export const AgentId = z
	.string()
	.regex(
		new RegExp(`^(?:main|agent_${ULID_BODY})$`),
		'must be "main" or "agent_" followed by 26 Crockford base32 characters',
	)
	.brand<"AgentId">();
/** An agent's ID: `main` or `agent_` plus a ULID. */
export type AgentId = z.infer<typeof AgentId>;

/** The root agent's ID, `main`. */
export const MAIN_AGENT_ID: AgentId = AgentId.parse("main");

/** Maps each ID prefix to its branded type. `newId("call")` returns a `CallId`. */
export interface IdTypes {
	readonly ses: SessionId;
	readonly msg: MessageId;
	readonly call: CallId;
	readonly req: RequestId;
	readonly turn: TurnId;
	readonly agent: AgentId;
}

/** One of the ID prefixes: `ses`, `msg`, `call`, `req`, `turn`, `agent`. */
export type IdPrefix = keyof IdTypes;

/** Makes a new ID for a prefix. Built by `createIdFactory` in `@pk/env` and passed in explicitly. */
export type NewId = <P extends IdPrefix>(prefix: P) => IdTypes[P];

/** The schema for each ID prefix, so a minted ID can be checked against its own rule. */
export const ID_SCHEMAS: {
	readonly [P in IdPrefix]: { parse(value: unknown): IdTypes[P] };
} = {
	ses: SessionId,
	msg: MessageId,
	call: CallId,
	req: RequestId,
	turn: TurnId,
	agent: AgentId,
};

/** The rule a provider ID follows: lowercase letters, digits, `_` and `-`, starting with a letter or digit, at most 32 characters. */
export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** A provider's ID, the key of a `providers` settings entry or a preset name (#19). */
export const ProviderId = z
	.string()
	.regex(
		PROVIDER_ID_PATTERN,
		`provider ID must match ${PROVIDER_ID_PATTERN.source}`,
	);
/** A provider's ID. */
export type ProviderId = z.infer<typeof ProviderId>;

/** The API format a provider speaks. It names a wire format, not a vendor field. */
export const ApiStyle = z.enum(["openai_chat", "anthropic_messages", "gemini"]);
/** The API format a provider speaks. */
export type ApiStyle = z.infer<typeof ApiStyle>;

/** What a model is used for (#21): the main conversation, summarizing, or subagents. */
export const ModelRole = z.enum(["main", "summarize", "subagent", "review"]);
/** What a model is used for. */
export type ModelRole = z.infer<typeof ModelRole>;

/** A model at a provider, like `{ provider: "openrouter", model: "anthropic/claude-x" }`. */
export const ModelRef = z
	.object({ provider: ProviderId, model: z.string().min(1) })
	.readonly();
/** A model at a provider. */
export type ModelRef = z.infer<typeof ModelRef>;

/** Why a `"provider/model"` string is not a valid model reference, or `undefined` when it is. */
function modelRefStringProblem(value: string): string | undefined {
	if (value.length === 0) {
		return 'model reference is empty; write it as "provider/model"';
	}
	const slash = value.indexOf("/");
	if (slash < 0) {
		return 'model reference has no "/"; write it as "provider/model"';
	}
	if (!PROVIDER_ID_PATTERN.test(value.slice(0, slash))) {
		return `the provider part before the first "/" must match ${PROVIDER_ID_PATTERN.source}`;
	}
	if (slash === value.length - 1) {
		return 'the model part after the first "/" is empty';
	}
	if (value[slash + 1] === "/" || /\s/.test(value)) {
		return 'the model part must not start with "/" or hold spaces, like "openrouter/anthropic/claude-x"';
	}
	return undefined;
}

const ModelRefString = z
	.string()
	.meta({
		description:
			'A model as "provider/model", split at the first "/", for example "openrouter/anthropic/claude-x".',
		pattern: "^[a-z0-9][a-z0-9_-]{0,31}/.+$",
	})
	.transform((value, ctx): ModelRef => {
		const problem = modelRefStringProblem(value);
		if (problem !== undefined) {
			ctx.issues.push({ code: "custom", message: problem, input: value });
			return z.NEVER;
		}
		const slash = value.indexOf("/");
		return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
	});

/**
 * A model reference as written in settings or flags: either a `ModelRef` object or the string
 * `"provider/model"`, split at the first `/`. Parsing always yields a `ModelRef`.
 */
export const ModelRefInput = z.union([ModelRef, ModelRefString], {
	error: (issue) =>
		typeof issue.input === "string"
			? modelRefStringProblem(issue.input)
			: undefined,
});
/** A model reference as written: a `ModelRef` object or a `"provider/model"` string. It parses to a `ModelRef`. */
export type ModelRefInput = z.input<typeof ModelRefInput>;

/** Turns a `ModelRef` back into its `"provider/model"` string. */
export function formatModelRef(ref: ModelRef): string {
	return `${ref.provider}/${ref.model}`;
}

/**
 * The main model while none is set up (spec 0042): no real provider serves it, so screens show
 * `NO_MODEL_LABEL` in its place, never this reference.
 */
export const NO_MODEL: ModelRef = { provider: "pk", model: "setup" };

/** What screens show for `NO_MODEL`. */
export const NO_MODEL_LABEL = "no model";

/** True when `ref` is `NO_MODEL`, the state before setup or after its key is removed. Pure. */
export function isNoModel(ref: ModelRef): boolean {
	return ref.provider === NO_MODEL.provider && ref.model === NO_MODEL.model;
}

/** The five effort levels in order, from fastest to smartest (spec 0045 AC-1). */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/** How hard a model thinks before it answers. Adapters turn it into their vendor's own field. */
export const EffortLevel = z.enum(EFFORT_LEVELS);
/** How hard a model thinks before it answers. */
export type EffortLevel = z.infer<typeof EffortLevel>;

function inEffortOrder(levels: readonly EffortLevel[]): boolean {
	return levels.every(
		(level, i) =>
			i === 0 ||
			EFFORT_LEVELS.indexOf(level) >
				EFFORT_LEVELS.indexOf(levels[i - 1] ?? "low"),
	);
}

/**
 * Which effort levels a model takes, and its own default when known (spec 0045 AC-2). `levels` is
 * an ordered subset of `EFFORT_LEVELS` without repeats; an empty list (only in settings) turns
 * support off. `default` must be one of `levels`.
 */
export const EffortSupport = z
	.strictObject({
		levels: z
			.array(EffortLevel)
			.readonly()
			.refine(
				inEffortOrder,
				"levels must be in order low, medium, high, xhigh, max, without repeats",
			),
		default: EffortLevel.optional(),
	})
	.refine(
		(s) => s.default === undefined || s.levels.includes(s.default),
		"default must be one of levels",
	)
	.readonly();
/** Which effort levels a model takes. */
export type EffortSupport = z.infer<typeof EffortSupport>;
