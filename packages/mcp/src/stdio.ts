import { spawn } from "node:child_process";
import type { Logger } from "@pk/env";
import { McpError } from "./errors.ts";
import { encodeLine, parseMessage, splitLines } from "./protocol.ts";
import type { OpenTransport } from "./transport.ts";

/** Stderr kept per server for the log, in characters (AC-3). */
export const STDERR_LOG_LIMIT = 4096;

/** A stdio transport: runs the command without a shell, one JSON message per line (AC-3). */
export function stdioTransport(input: {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Readonly<Record<string, string>>;
	readonly cwd: string;
	readonly logger: Logger;
	readonly server: string;
}): OpenTransport {
	return (handlers) =>
		new Promise((resolve, reject) => {
			const child = spawn(input.command, [...input.args], {
				cwd: input.cwd,
				env: input.env,
				stdio: ["pipe", "pipe", "pipe"],
			});
			let buffer = "";
			let stderr = "";
			let started = false;
			let ended = false;
			const end = (reason: string) => {
				if (ended) return;
				ended = true;
				if (stderr !== "") {
					input.logger.warn("mcp server stderr", {
						server: input.server,
						stderr: stderr.slice(-STDERR_LOG_LIMIT),
					});
				}
				handlers.onClose(reason);
			};
			child.stdout.setEncoding("utf8");
			child.stdout.on("data", (chunk: string) => {
				const split = splitLines(buffer, chunk);
				buffer = split.rest;
				for (const line of split.lines) {
					const message = parseMessage(line);
					if (message === undefined) {
						input.logger.warn("mcp server sent a line that is not JSON-RPC", {
							server: input.server,
						});
					} else {
						handlers.onMessage(message);
					}
				}
			});
			child.stderr.setEncoding("utf8");
			child.stderr.on("data", (chunk: string) => {
				stderr = (stderr + chunk).slice(-STDERR_LOG_LIMIT);
			});
			child.stdin.on("error", () => {
				// The exit handler reports it.
			});
			child.on("error", (error) => {
				if (!started) {
					started = true;
					ended = true;
					reject(
						new McpError(
							"mcp.start",
							`Could not start ${input.command}: ${error.message}`,
						),
					);
					return;
				}
				end(error.message);
			});
			child.on("exit", (code, signal) => {
				end(
					signal === null
						? `exited with code ${code ?? "?"}`
						: `killed by ${signal}`,
				);
			});
			child.on("spawn", () => {
				started = true;
				resolve({
					send: (message) =>
						new Promise<void>((done, fail) => {
							if (ended || !child.stdin.writable) {
								fail(new McpError("mcp.closed", "The server is not running."));
								return;
							}
							child.stdin.write(encodeLine(message), (error) =>
								error == null
									? done()
									: fail(new McpError("mcp.closed", error.message)),
							);
						}),
					close: async () => {
						if (ended) return;
						child.stdin.end();
						const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
						child.kill("SIGTERM");
						await new Promise<void>((done) => {
							if (ended) done();
							else child.once("exit", () => done());
						});
						clearTimeout(timer);
					},
				});
			});
		});
}
