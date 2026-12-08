import type { JsonObject } from "@pk/schema";
import { McpError } from "./errors.ts";
import {
	CallToolResult,
	InitializeResult,
	MCP_PROTOCOL_VERSION,
	type McpToolInfo,
	type ServerMessage,
	ToolsListResult,
} from "./protocol.ts";
import type { McpTransport, OpenTransport } from "./transport.ts";

/** A connected MCP client (spec 0035 AC-2). */
export interface McpClient {
	readonly serverName: string | undefined;
	/** Every tool, across all `tools/list` pages. */
	listTools(): Promise<readonly McpToolInfo[]>;
	callTool(
		name: string,
		args: JsonObject,
		signal: AbortSignal,
	): Promise<CallToolResult>;
	/** True until the connection ends. */
	alive(): boolean;
	close(): Promise<void>;
}

/** Timers, passed in so tests can drive them. */
export interface ClientOptions {
	readonly clientVersion: string;
	/** How long a request may wait for its answer. */
	readonly timeoutMs: number;
	/** How long `tools/call` may wait; `timeoutMs` when absent. */
	readonly callTimeoutMs?: number;
	readonly setTimer: (fire: () => void, ms: number) => () => void;
	/** Called once when the connection ends. */
	readonly onClose?: (reason: string) => void;
}

interface Pending {
	readonly resolve: (value: unknown) => void;
	readonly reject: (error: McpError) => void;
	readonly cancelTimer: () => void;
}

/** Connects, runs the `initialize` handshake, and returns the client (AC-2). */
export async function connectMcpClient(
	open: OpenTransport,
	options: ClientOptions,
): Promise<McpClient> {
	const pending = new Map<number | string, Pending>();
	let nextId = 1;
	let closed: string | undefined;
	let transport: McpTransport | undefined;

	const failAll = (error: McpError) => {
		const all = [...pending.values()];
		pending.clear();
		for (const p of all) {
			p.cancelTimer();
			p.reject(error);
		}
	};

	const reply = (id: number | string, body: Record<string, unknown>) => {
		void transport
			?.send({ jsonrpc: "2.0", id, ...body })
			.catch(() => undefined);
	};

	const onMessage = (message: ServerMessage) => {
		if ("method" in message) {
			// A request from the server: answer ping, refuse the rest.
			if (message.id === undefined) return;
			if (message.method === "ping") reply(message.id, { result: {} });
			else
				reply(message.id, {
					error: {
						code: -32601,
						message: `Method not found: ${message.method}`,
					},
				});
			return;
		}
		if (message.id === null) return;
		const waiting = pending.get(message.id);
		if (waiting === undefined) return;
		pending.delete(message.id);
		waiting.cancelTimer();
		if ("error" in message) {
			waiting.reject(
				new McpError(
					"mcp.server",
					`The server answered with an error: ${message.error.message}`,
				),
			);
		} else {
			waiting.resolve(message.result);
		}
	};

	transport = await open({
		onMessage,
		onClose: (reason) => {
			if (closed !== undefined) return;
			closed = reason;
			failAll(new McpError("mcp.closed", `The server closed: ${reason}`));
			options.onClose?.(reason);
		},
	});
	const live = transport;

	const request = (
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		timeoutMs = options.timeoutMs,
	): Promise<unknown> => {
		if (closed !== undefined) {
			return Promise.reject(
				new McpError("mcp.closed", `The server closed: ${closed}`),
			);
		}
		const id = nextId;
		nextId += 1;
		return new Promise<unknown>((resolve, reject) => {
			const onAbort = () => {
				const waiting = pending.get(id);
				if (waiting === undefined) return;
				pending.delete(id);
				waiting.cancelTimer();
				void live
					.send({
						jsonrpc: "2.0",
						method: "notifications/cancelled",
						params: { requestId: id, reason: "interrupted" },
					})
					.catch(() => undefined);
				reject(new McpError("mcp.closed", "The call was interrupted."));
			};
			const cancelTimer = options.setTimer(() => {
				if (!pending.has(id)) return;
				pending.delete(id);
				signal?.removeEventListener("abort", onAbort);
				reject(
					new McpError(
						"mcp.timeout",
						`The server did not answer ${method} within ${Math.round(timeoutMs / 1000)}s.`,
					),
				);
			}, timeoutMs);
			pending.set(id, {
				resolve: (value) => {
					signal?.removeEventListener("abort", onAbort);
					resolve(value);
				},
				reject: (error) => {
					signal?.removeEventListener("abort", onAbort);
					reject(error);
				},
				cancelTimer,
			});
			if (signal !== undefined) {
				if (signal.aborted) {
					onAbort();
					return;
				}
				signal.addEventListener("abort", onAbort, { once: true });
			}
			live
				.send({ jsonrpc: "2.0", id, method, params })
				.catch((error: unknown) => {
					const waiting = pending.get(id);
					if (waiting === undefined) return;
					pending.delete(id);
					waiting.cancelTimer();
					waiting.reject(
						error instanceof McpError
							? error
							: new McpError(
									"mcp.closed",
									`Could not send to the server: ${String(error)}`,
								),
					);
				});
		});
	};

	const parse = <T>(
		schema: {
			safeParse(v: unknown): { success: true; data: T } | { success: false };
		},
		value: unknown,
		what: string,
	): T => {
		const parsed = schema.safeParse(value);
		if (!parsed.success) {
			throw new McpError(
				"mcp.protocol",
				`The server sent a malformed ${what} result.`,
			);
		}
		return parsed.data;
	};

	let init: ReturnType<typeof InitializeResult.parse>;
	try {
		init = parse(
			InitializeResult,
			await request("initialize", {
				protocolVersion: MCP_PROTOCOL_VERSION,
				capabilities: {},
				clientInfo: { name: "pk", version: options.clientVersion },
			}),
			"initialize",
		);
		await live.send({ jsonrpc: "2.0", method: "notifications/initialized" });
	} catch (error) {
		await live.close().catch(() => undefined);
		throw error;
	}

	return {
		serverName: init.serverInfo?.name,
		async listTools() {
			const tools: McpToolInfo[] = [];
			let cursor: string | undefined;
			for (let page = 0; page < 100; page += 1) {
				const result = parse(
					ToolsListResult,
					await request("tools/list", cursor === undefined ? {} : { cursor }),
					"tools/list",
				);
				tools.push(...result.tools);
				cursor = result.nextCursor;
				if (cursor === undefined) break;
			}
			return tools;
		},
		async callTool(name, args, signal) {
			return parse(
				CallToolResult,
				await request(
					"tools/call",
					{ name, arguments: args },
					signal,
					options.callTimeoutMs ?? options.timeoutMs,
				),
				"tools/call",
			);
		},
		alive: () => closed === undefined,
		async close() {
			if (closed === undefined) {
				closed = "closed by pk";
				failAll(new McpError("mcp.closed", "The server was closed."));
			}
			await live.close().catch(() => undefined);
		},
	};
}
