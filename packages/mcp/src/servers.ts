import type { Logger } from "@pk/env";
import type { JsonObject, McpServerConfig } from "@pk/schema";
import type { Tool } from "@pk/tools";
import {
	type ClientOptions,
	connectMcpClient,
	type McpClient,
} from "./client.ts";
import { McpError } from "./errors.ts";
import type { CallToolResult } from "./protocol.ts";
import { mcpTool } from "./tool.ts";
import type { OpenTransport } from "./transport.ts";

/** How one server is doing (AC-7). */
export interface McpStatus {
	readonly name: string;
	readonly transport: "stdio" | "http";
	readonly state: "connected" | "failed" | "crashed" | "disabled";
	readonly tools: number;
	readonly error?: string;
}

/** The connected servers: their tools, statuses and warnings (AC-6). */
export interface McpServers {
	readonly tools: readonly Tool[];
	readonly warnings: readonly string[];
	statuses(): readonly McpStatus[];
	close(): Promise<void>;
}

const message = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

/** Connects every enabled server in parallel (AC-6). Never throws. */
export async function connectMcpServers(input: {
	readonly servers: Readonly<Record<string, McpServerConfig>>;
	/** Opens a transport for one server. */
	readonly open: (name: string, config: McpServerConfig) => OpenTransport;
	readonly client: Omit<ClientOptions, "onClose">;
	/** Names already taken by pk's own tools. */
	readonly reserved: readonly string[];
	readonly logger: Logger;
}): Promise<McpServers> {
	const entries = Object.entries(input.servers);
	const state = new Map<string, McpStatus>();
	const clients = new Map<string, McpClient>();

	const connect = async (
		name: string,
		config: McpServerConfig,
	): Promise<McpClient> => {
		const client = await connectMcpClient(input.open(name, config), {
			...input.client,
			onClose: (reason) => {
				const now = state.get(name);
				if (now === undefined || now.state !== "connected") return;
				input.logger.warn("mcp server closed", { server: name, reason });
				state.set(name, { ...now, state: "crashed", error: reason });
			},
		});
		clients.set(name, client);
		return client;
	};

	const results = await Promise.all(
		entries.map(async ([name, config]) => {
			const transport = "command" in config ? "stdio" : "http";
			if (config.disabled === true) {
				state.set(name, { name, transport, state: "disabled", tools: 0 });
				return { name, config, tools: [] };
			}
			try {
				const client = await connect(name, config);
				const tools = await client.listTools();
				state.set(name, {
					name,
					transport,
					state: "connected",
					tools: tools.length,
				});
				return { name, config, tools };
			} catch (error) {
				await clients.get(name)?.close();
				clients.delete(name);
				state.set(name, {
					name,
					transport,
					state: "failed",
					tools: 0,
					error: message(error),
				});
				input.logger.warn("mcp server failed", {
					server: name,
					error: message(error),
				});
				return { name, config, tools: [], failed: message(error) };
			}
		}),
	);

	const call =
		(name: string, config: McpServerConfig) =>
		async (
			tool: string,
			args: JsonObject,
			signal: AbortSignal,
		): Promise<CallToolResult> => {
			let client = clients.get(name);
			const now = state.get(name);
			if (client === undefined || !client.alive()) {
				if (now?.state !== "crashed") {
					throw new McpError(
						"mcp.closed",
						`The MCP server ${name} is not running${now?.error === undefined ? "" : `: ${now.error}`}.`,
					);
				}
				// AC-6: one restart after a crash.
				try {
					client = await connect(name, config);
					state.set(name, { ...now, state: "connected" });
				} catch (error) {
					state.set(name, { ...now, state: "failed", error: message(error) });
					throw new McpError(
						"mcp.closed",
						`The MCP server ${name} crashed and could not restart: ${message(error)}`,
					);
				}
			}
			return client.callTool(tool, args, signal);
		};

	const taken = new Set(input.reserved);
	const warnings: string[] = [];
	const tools: Tool[] = [];
	for (const result of results) {
		if ("failed" in result && result.failed !== undefined) {
			warnings.push(
				`The MCP server ${result.name} failed to start: ${result.failed}. Run /mcp for status.`,
			);
		}
		for (const info of result.tools) {
			const tool = mcpTool(result.name, info, call(result.name, result.config));
			if (taken.has(tool.definition.name)) {
				warnings.push(
					`The MCP tool ${info.name} from ${result.name} was skipped: the name ${tool.definition.name} is taken.`,
				);
				continue;
			}
			taken.add(tool.definition.name);
			tools.push(tool);
		}
	}

	return {
		tools,
		warnings,
		statuses: () =>
			entries.flatMap(([name]) => {
				const s = state.get(name);
				return s === undefined ? [] : [s];
			}),
		close: async () => {
			await Promise.all([...clients.values()].map((c) => c.close()));
		},
	};
}

/** `/mcp` lines (AC-7). Pure. */
export function statusLines(statuses: readonly McpStatus[]): readonly string[] {
	if (statuses.length === 0) {
		return [
			'No MCP servers configured. Add "mcpServers" to your user settings.json.',
		];
	}
	return statuses.map(
		(s) =>
			`${s.name}  ${s.transport}  ${s.state}  ${s.tools} tool${s.tools === 1 ? "" : "s"}${s.error === undefined ? "" : `  (${s.error})`}`,
	);
}
