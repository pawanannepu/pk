import { McpError } from "./errors.ts";
import { parseMessage, parseSse } from "./protocol.ts";
import type { OpenTransport } from "./transport.ts";

/** The `fetch` the HTTP transport uses, passed in. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** A streamable HTTP transport (AC-4). */
export function httpTransport(input: {
	readonly url: string;
	readonly headers: Readonly<Record<string, string>>;
	readonly fetch: Fetch;
}): OpenTransport {
	return async (handlers) => {
		let sessionId: string | undefined;
		let closed = false;
		const controller = new AbortController();
		const headers = (): Record<string, string> => ({
			...input.headers,
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2025-06-18",
			...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
		});
		return {
			async send(message) {
				if (closed)
					throw new McpError("mcp.closed", "The connection is closed.");
				let response: Response;
				try {
					response = await input.fetch(input.url, {
						method: "POST",
						headers: headers(),
						body: JSON.stringify(message),
						signal: controller.signal,
					});
				} catch (error) {
					throw new McpError(
						"mcp.closed",
						`Could not reach ${input.url}: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
				const id = response.headers.get("mcp-session-id");
				if (id !== null) sessionId = id;
				if (response.status === 404 && sessionId !== undefined) {
					closed = true;
					handlers.onClose("the server ended the session");
					throw new McpError("mcp.closed", "The server ended the session.");
				}
				if (!response.ok) {
					throw new McpError(
						"mcp.server",
						`The server answered HTTP ${response.status}.`,
					);
				}
				if (response.status === 202) return;
				const type = response.headers.get("content-type") ?? "";
				const body = await response.text();
				const payloads = type.includes("text/event-stream")
					? parseSse(body)
					: [body];
				for (const payload of payloads) {
					if (payload.trim() === "") continue;
					const parsed = parseMessage(payload);
					if (parsed !== undefined) handlers.onMessage(parsed);
				}
			},
			async close() {
				if (closed) return;
				closed = true;
				if (sessionId !== undefined) {
					await input
						.fetch(input.url, { method: "DELETE", headers: headers() })
						.catch(() => undefined);
				}
				controller.abort();
			},
		};
	};
}
