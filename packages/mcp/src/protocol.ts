import { JsonObject } from "@pk/schema";
import { z } from "zod";

/** The MCP protocol version pk speaks (spec 0035 AC-2). */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

const Id = z.union([z.number(), z.string()]);

/** One JSON-RPC message from a server: a response, a request or a notification. */
export const ServerMessage = z.union([
	z.object({
		jsonrpc: z.literal("2.0"),
		id: Id,
		result: z.unknown(),
	}),
	z.object({
		jsonrpc: z.literal("2.0"),
		id: Id.nullable(),
		error: z.object({
			code: z.number(),
			message: z.string(),
			data: z.unknown().optional(),
		}),
	}),
	z.object({
		jsonrpc: z.literal("2.0"),
		method: z.string(),
		id: Id.optional(),
		params: z.unknown().optional(),
	}),
]);
/** One JSON-RPC message from a server. */
export type ServerMessage = z.infer<typeof ServerMessage>;

/** The parts of an `initialize` result pk reads. */
export const InitializeResult = z.looseObject({
	protocolVersion: z.string(),
	serverInfo: z
		.looseObject({ name: z.string(), version: z.string().optional() })
		.optional(),
});

/** One tool a server offers. */
export const McpToolInfo = z.looseObject({
	name: z.string().min(1),
	description: z.string().optional(),
	inputSchema: JsonObject.optional(),
	annotations: z
		.looseObject({ readOnlyHint: z.boolean().optional() })
		.optional(),
});
/** One tool a server offers. */
export type McpToolInfo = z.infer<typeof McpToolInfo>;

/** A `tools/list` page. */
export const ToolsListResult = z.looseObject({
	tools: z.array(McpToolInfo),
	nextCursor: z.string().optional(),
});

/** One content item of a tool result. */
export const McpContent = z.looseObject({
	type: z.string(),
	text: z.string().optional(),
	data: z.string().optional(),
	mimeType: z.string().optional(),
});
/** One content item of a tool result. */
export type McpContent = z.infer<typeof McpContent>;

/** A `tools/call` result. */
export const CallToolResult = z.looseObject({
	content: z.array(McpContent).default([]),
	isError: z.boolean().optional(),
	structuredContent: z.unknown().optional(),
});
/** A `tools/call` result. */
export type CallToolResult = z.infer<typeof CallToolResult>;

/** One message as one line of JSON (stdio framing, AC-3). Pure. */
export const encodeLine = (message: unknown): string =>
	`${JSON.stringify(message)}\n`;

/** Splits a byte stream into lines; keeps the unfinished tail. Pure: returns a new state. */
export function splitLines(
	buffer: string,
	chunk: string,
): { readonly lines: readonly string[]; readonly rest: string } {
	const parts = (buffer + chunk).split("\n");
	const rest = parts.pop() ?? "";
	return {
		lines: parts
			.map((l) => l.replace(/\r$/, ""))
			.filter((l) => l.trim() !== ""),
		rest,
	};
}

/** The `data:` payloads of every event in an SSE body (AC-4). Pure. */
export function parseSse(body: string): readonly string[] {
	return body
		.replace(/\r\n/g, "\n")
		.split("\n\n")
		.flatMap((event) => {
			const data = event
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).replace(/^ /, ""));
			return data.length === 0 ? [] : [data.join("\n")];
		});
}

/** Parses one wire message, or `undefined` when it is not JSON-RPC. Pure. */
export function parseMessage(text: string): ServerMessage | undefined {
	try {
		const parsed = ServerMessage.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}
