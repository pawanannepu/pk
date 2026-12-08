import {
	ImageBlock,
	type JsonObject,
	TOOL_NAME_PATTERN,
	type ToolResultContentBlock,
} from "@pk/schema";
import type { Tool, ToolOutcome } from "@pk/tools";
import type { CallToolResult, McpToolInfo } from "./protocol.ts";

/** `mcp__<server>__<tool>`, cleaned to the tool name pattern and cut to 64 characters (AC-5). Pure. */
export function mcpToolName(server: string, tool: string): string {
	const name = `mcp__${server}__${tool}`
		.replace(/[^a-zA-Z0-9_-]/g, "_")
		.slice(0, 64);
	return TOOL_NAME_PATTERN.test(name) ? name : "mcp__tool";
}

const placeholder = (type: string): ToolResultContentBlock => ({
	type: "text",
	text: `[${type} content omitted]`,
});

/** A `tools/call` result as a tool outcome (AC-5). Pure. */
export function resultOutcome(result: CallToolResult): ToolOutcome {
	const content = result.content.map((item): ToolResultContentBlock => {
		if (item.type === "text") return { type: "text", text: item.text ?? "" };
		if (item.type === "image") {
			const image = ImageBlock.safeParse({
				type: "image",
				mediaType: item.mimeType,
				data: item.data,
			});
			return image.success ? image.data : placeholder("image");
		}
		if (item.type === "resource") {
			const resource: unknown = Reflect.get(item, "resource");
			const text =
				typeof resource === "object" && resource !== null
					? Reflect.get(resource, "text")
					: undefined;
			if (typeof text === "string") return { type: "text", text };
		}
		return placeholder(item.type);
	});
	const blocks =
		content.length > 0
			? content
			: result.structuredContent !== undefined
				? [
						{
							type: "text" as const,
							text: JSON.stringify(result.structuredContent),
						},
					]
				: [{ type: "text" as const, text: "(no output)" }];
	return { content: blocks, isError: result.isError === true };
}

const ANY_OBJECT: JsonObject = { type: "object", additionalProperties: true };

/** One server tool as a pk `Tool` (AC-5). `call` sends `tools/call`, restarting a crashed server. */
export function mcpTool(
	server: string,
	info: McpToolInfo,
	call: (
		name: string,
		args: JsonObject,
		signal: AbortSignal,
	) => Promise<CallToolResult>,
): Tool {
	const name = mcpToolName(server, info.name);
	const schema = info.inputSchema;
	return {
		definition: {
			name,
			description: `${info.description ?? info.name} (MCP server ${server})`,
			inputSchema:
				schema !== undefined && schema.type === "object" ? schema : ANY_OBJECT,
			kind: info.annotations?.readOnlyHint === true ? "network" : "execute",
		},
		validate: (raw) => ({ ok: true, input: raw }),
		async execute(input, ctx) {
			const args: JsonObject =
				typeof input === "object" && input !== null && !Array.isArray(input)
					? Object.fromEntries(Object.entries(input))
					: {};
			return resultOutcome(await call(info.name, args, ctx.signal));
		},
		permissionKey: () => name,
		permissionTarget: () => undefined,
	};
}
