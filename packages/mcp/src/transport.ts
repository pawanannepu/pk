import type { ServerMessage } from "./protocol.ts";

/** What a transport reports back to the client. */
export interface TransportHandlers {
	onMessage(message: ServerMessage): void;
	/** The connection ended; no more messages come. */
	onClose(reason: string): void;
}

/** A live connection to one server. */
export interface McpTransport {
	/** Sends one JSON-RPC message. Throws an `McpError` when it cannot. */
	send(message: Readonly<Record<string, unknown>>): Promise<void>;
	close(): Promise<void>;
}

/** Opens a transport; throws an `McpError` (`mcp.start`) when it cannot. */
export type OpenTransport = (
	handlers: TransportHandlers,
) => Promise<McpTransport>;
