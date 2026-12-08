import type { Logger } from "@pk/env";
import {
	connectMcpServers,
	type Fetch,
	httpTransport,
	type McpServers,
	statusLines,
	stdioTransport,
} from "@pk/mcp";
import type { Settings } from "@pk/schema";
import type { SlashCommand } from "@pk/tui";

/** How long one server may take to answer a request other than a tool call (spec 0035). */
export const MCP_START_TIMEOUT_MS = 10_000;
/** How long a tool call may wait for its answer. */
export const MCP_CALL_TIMEOUT_MS = 300_000;

/** Connects the configured MCP servers, or `undefined` when there are none (spec 0035 AC-6). */
export async function setupMcp(input: {
	readonly settings: Settings;
	readonly projectRoot: string;
	/** The scrubbed environment commands get; a server's own `env` is laid over it. */
	readonly env: Readonly<Record<string, string>>;
	/** Tool names pk already uses. */
	readonly reserved: readonly string[];
	readonly fetch: Fetch;
	readonly logger: Logger;
	readonly pkVersion: string;
}): Promise<McpServers | undefined> {
	const servers = input.settings.mcpServers;
	if (servers === undefined || Object.keys(servers).length === 0)
		return undefined;
	const setTimer = (fire: () => void, ms: number) => {
		const timer = setTimeout(fire, ms);
		return () => clearTimeout(timer);
	};
	const result = await connectMcpServers({
		servers,
		open: (name, config) =>
			"command" in config
				? stdioTransport({
						command: config.command,
						args: config.args ?? [],
						env: { ...input.env, ...config.env },
						cwd: config.cwd ?? input.projectRoot,
						logger: input.logger,
						server: name,
					})
				: httpTransport({
						url: config.url,
						headers: config.headers ?? {},
						fetch: input.fetch,
					}),
		client: {
			clientVersion: input.pkVersion,
			timeoutMs: MCP_START_TIMEOUT_MS,
			callTimeoutMs: MCP_CALL_TIMEOUT_MS,
			setTimer,
		},
		reserved: input.reserved,
		logger: input.logger,
	});
	return result;
}

/** `/mcp`: each server's transport, state, tool count and last error (AC-7). */
export function mcpCommand(servers: McpServers | undefined): SlashCommand {
	return {
		name: "mcp",
		description: "show MCP server status",
		source: "pk",
		run(_args, ctx) {
			ctx.print("MCP servers", statusLines(servers?.statuses() ?? []));
		},
	};
}
