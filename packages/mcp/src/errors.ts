import { PkError } from "@pk/env";

/** The stable codes an MCP failure carries (spec 0035). */
export type McpErrorCode =
	| "mcp.timeout"
	| "mcp.closed"
	| "mcp.protocol"
	| "mcp.server"
	| "mcp.start";

/** An MCP client or transport failure. */
export class McpError extends PkError {
	declare readonly code: McpErrorCode;

	constructor(
		code: McpErrorCode,
		message: string,
		options?: { cause?: unknown },
	) {
		super(code, message, options);
	}
}
