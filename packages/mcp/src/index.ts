/** A connected MCP client, and how to connect one (spec 0035 AC-2). */
export {
	type ClientOptions,
	connectMcpClient,
	type McpClient,
} from "./client.ts";
/** The MCP failure class and its codes. */
export { McpError, type McpErrorCode } from "./errors.ts";
/** The streamable HTTP transport (AC-4). */
export { type Fetch, httpTransport } from "./http.ts";
/** Wire shapes and pure framing helpers. */
export {
	CallToolResult,
	encodeLine,
	MCP_PROTOCOL_VERSION,
	McpToolInfo,
	parseMessage,
	parseSse,
	splitLines,
} from "./protocol.ts";
/** Connecting every configured server, and `/mcp` lines (AC-6, AC-7). */
export {
	connectMcpServers,
	type McpServers,
	type McpStatus,
	statusLines,
} from "./servers.ts";
/** The stdio transport (AC-3). */
export { STDERR_LOG_LIMIT, stdioTransport } from "./stdio.ts";
/** Server tools as pk tools (AC-5). */
export { mcpTool, mcpToolName, resultOutcome } from "./tool.ts";
/** The transport port. */
export type {
	McpTransport,
	OpenTransport,
	TransportHandlers,
} from "./transport.ts";
