/**
 * @pk/schema: the shapes every package shares, each a Zod 4 schema with its `z.infer` type, plus pure,
 * non throwing helpers beside them. Messages and content blocks, tool definitions, calls and results,
 * usage and cost, provider stream events, the `AgentEvent` union, saved file records and settings.
 *
 * pk owns these shapes: no vendor field appears here, and each provider adapter translates at its edge.
 * Spec: docs/specs/0002-core-data-model/index.md. Depends on `zod` only (spec 0001 module map).
 */
export {
	AssistantContentBlock,
	AssistantMessage,
	ImageBlock,
	ImageMediaType,
	Message,
	ReasoningBlock,
	ReasoningReplay,
	StopReason,
	TextBlock,
	TOOL_NAME_PATTERN,
	ToolCallBlock,
	ToolName,
	ToolResultBlock,
	ToolResultContentBlock,
	toolCallsOf,
	toolResultsOf,
	UserContentBlock,
	UserMessage,
} from "./conversation.ts";
/** Cost breakdowns per model, and the token and dollar formatting shared by `tui` and `cli` (spec 0021). */
export {
	type CostBreakdown,
	type CostCall,
	type CostRow,
	costBreakdown,
	formatMicroUsd,
	formatTokens,
} from "./cost.ts";
export { FileTouch, ToolDisplayDetails } from "./display.ts";
export {
	AgentEvent,
	type AgentEventOf,
	type AgentEventType,
	AskReason,
	AUTO_BLOCKED_TEXT,
	classifyResultText,
	DENIED_TEXT,
	DENY_RULE_TEXT,
	NOT_RUN_TEXT,
	PermissionAnswer,
	PLAN_BLOCKED_TEXT,
	type ResultOutcome,
	SubagentRef,
	TodoItem,
	TurnEndReason,
	TurnError,
} from "./events.ts";
export {
	FakeError,
	FakeScript,
	FakeStep,
	ProviderErrorCode,
} from "./fake-script.ts";
/** The `pk -p --output-format json` contract (spec 0025). */
export {
	HEADLESS_OUTPUT_VERSION,
	HeadlessResult,
	HeadlessStatus,
	headlessResultJsonSchema,
} from "./headless.ts";
export { jsonSchemaOf, toolInputJsonSchema } from "./json-schema.ts";
/** Live model lists from each provider's `/models` endpoint, and their disk cache. */
export {
	LiveModel,
	listBodyItems,
	liveModel,
	liveModelsOf,
	ModelListCache,
	NOT_CHAT_MODEL,
	NumericValue,
	positiveCount,
} from "./live-model.ts";
/** OAuth token shapes for subscription sign in (spec 0029). */
export { OAuthTokenResponse, StoredTokens } from "./oauth.ts";
export {
	AgentId,
	ApiStyle,
	CallId,
	EFFORT_LEVELS,
	EffortLevel,
	EffortSupport,
	formatModelRef,
	ID_SCHEMAS,
	type IdPrefix,
	type IdTypes,
	isNoModel,
	JsonObject,
	JsonValue,
	MAIN_AGENT_ID,
	MessageId,
	ModelRef,
	ModelRefInput,
	ModelRole,
	type NewId,
	NO_MODEL,
	NO_MODEL_LABEL,
	PROVIDER_ID_PATTERN,
	ProviderId,
	RequestId,
	SessionId,
	Timestamp,
	TurnId,
} from "./primitives.ts";
export {
	Cost,
	CostTotals,
	MicroUsd,
	ModelRequest,
	ProviderStreamEvent,
	sumCosts,
	sumUsage,
	ToolDefinition,
	ToolKind,
	Usage,
} from "./provider.ts";
export { CostRecord, HistoryEntry } from "./records.ts";
export {
	type ConversationIssue,
	type ConversationIssueCode,
	checkConversation,
	REPAIRED_RESULT_TEXT,
	type RepairOptions,
	type RepairResult,
	repairConversation,
} from "./repair.ts";
export {
	CompactionRecord,
	type FoldOptions,
	foldSessionRecords,
	MessageRecord,
	ModelChangeRecord,
	SESSION_MIGRATIONS,
	SESSION_VERSION,
	SessionHeader,
	type SessionMigration,
	SessionRecord,
	type SessionState,
	sessionBlobHashes,
	sessionRecordFromEvent,
	TodoRecord,
	TurnEndRecord,
	UsageRecord,
} from "./session.ts";
export {
	API_KEY_IN_FILE_MESSAGE,
	ApiKeySource,
	applySettingsRenames,
	dropUserOnlySettings,
	HookCommand,
	Hooks,
	MCP_SERVER_NAME,
	McpHttpServer,
	McpServerConfig,
	McpStdioServer,
	ModelOverride,
	ModelPrices,
	PermissionMode,
	ProviderSettings,
	parseSettingsLayer,
	SETTINGS_RENAMES,
	Settings,
	type SettingsInput,
	type SettingsIssue,
	type SettingsKeyChange,
	type SettingsLayerResult,
	settingsJsonSchema,
	USER_ONLY_SETTINGS,
	WebSettings,
} from "./settings.ts";
export {
	BlobRef,
	type BlobToWrite,
	blobHashesOf,
	fromStoredMessage,
	IMAGE_UNAVAILABLE_TEXT,
	StoredImageBlock,
	StoredMessage,
	StoredToolResultBlock,
	StoredToolResultContentBlock,
	StoredUserContentBlock,
	StoredUserMessage,
	type ToStoredOptions,
	toStoredMessage,
} from "./stored.ts";
export {
	checkStreamOrder,
	type StreamIssue,
	type StreamIssueCode,
} from "./stream-order.ts";
