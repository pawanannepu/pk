import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { silentLogger } from "@pk/env";
import type { McpServerConfig } from "@pk/schema";
import { connectMcpClient } from "./client.ts";
import { McpError } from "./errors.ts";
import { httpTransport } from "./http.ts";
import { parseSse, splitLines } from "./protocol.ts";
import { connectMcpServers, statusLines } from "./servers.ts";
import { stdioTransport } from "./stdio.ts";
import { mcpTool, mcpToolName, resultOutcome } from "./tool.ts";
import type { OpenTransport, TransportHandlers } from "./transport.ts";

type Msg = Readonly<Record<string, unknown>>;

/** An in memory server: `answer` decides the reply to each request. */
function fakeServer(answer: (msg: Msg) => unknown | undefined): {
	open: OpenTransport;
	sent: Msg[];
	crash: (reason: string) => void;
} {
	const sent: Msg[] = [];
	let handlers: TransportHandlers | undefined;
	return {
		sent,
		crash: (reason) => handlers?.onClose(reason),
		open: async (h) => {
			handlers = h;
			return {
				send: async (msg) => {
					sent.push(msg);
					if (typeof msg.id !== "number") return;
					const result = answer(msg);
					if (result === undefined) return;
					queueMicrotask(() =>
						h.onMessage({ jsonrpc: "2.0", id: Number(msg.id), result }),
					);
				},
				close: async () => {},
			};
		},
	};
}

const INIT = { protocolVersion: "2025-06-18", serverInfo: { name: "fake" } };

const standard = (msg: Msg): unknown => {
	const params = (msg.params ?? {}) as Record<string, unknown>;
	switch (msg.method) {
		case "initialize":
			return INIT;
		case "tools/list":
			return params.cursor === undefined
				? {
						tools: [{ name: "echo", inputSchema: { type: "object" } }],
						nextCursor: "2",
					}
				: { tools: [{ name: "peek", annotations: { readOnlyHint: true } }] };
		case "tools/call":
			return {
				content: [{ type: "text", text: JSON.stringify(params.arguments) }],
			};
		default:
			return undefined;
	}
};

const timers = () => {
	const fires: (() => void)[] = [];
	return {
		fires,
		setTimer: (fire: () => void) => {
			fires.push(fire);
			return () => {
				const i = fires.indexOf(fire);
				if (i >= 0) fires.splice(i, 1);
			};
		},
	};
};

const opts = (
	setTimer: (fire: () => void, ms: number) => () => void = timers().setTimer,
) => ({
	clientVersion: "0.0.0",
	timeoutMs: 1000,
	setTimer,
});

describe("framing (AC-3, AC-4)", () => {
	test("splitLines keeps the unfinished tail", () => {
		const a = splitLines("", '{"a":1}\n{"b"');
		expect(a).toEqual({ lines: ['{"a":1}'], rest: '{"b"' });
		expect(splitLines(a.rest, ":2}\r\n")).toEqual({
			lines: ['{"b":2}'],
			rest: "",
		});
	});
	test("parseSse joins data lines per event", () => {
		expect(
			parseSse(
				'event: message\ndata: {"a":1}\n\ndata: x\ndata: y\n\n: comment\n\n',
			),
		).toEqual(['{"a":1}', "x\ny"]);
	});
});

describe("the client (AC-2)", () => {
	test("handshake, then paged tools/list", async () => {
		const server = fakeServer(standard);
		const client = await connectMcpClient(server.open, opts());
		expect(client.serverName).toBe("fake");
		expect(server.sent.map((m) => m.method)).toEqual([
			"initialize",
			"notifications/initialized",
		]);
		expect(server.sent[0]?.params).toMatchObject({
			protocolVersion: "2025-06-18",
			clientInfo: { name: "pk" },
		});
		const tools = await client.listTools();
		expect(tools.map((t) => t.name)).toEqual(["echo", "peek"]);
	});

	test("a request with no answer times out", async () => {
		const t = timers();
		const server = fakeServer((msg) =>
			msg.method === "initialize" ? INIT : undefined,
		);
		const client = await connectMcpClient(server.open, opts(t.setTimer));
		const call = client.callTool("echo", {}, new AbortController().signal);
		for (const fire of [...t.fires]) fire();
		const error = await call.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(McpError);
		expect((error as McpError).code).toBe("mcp.timeout");
	});

	test("an abort sends notifications/cancelled", async () => {
		const server = fakeServer((msg) =>
			msg.method === "initialize" ? INIT : undefined,
		);
		const client = await connectMcpClient(server.open, opts());
		const controller = new AbortController();
		const call = client.callTool("echo", {}, controller.signal);
		controller.abort();
		await call.catch(() => undefined);
		const cancel = server.sent.find(
			(m) => m.method === "notifications/cancelled",
		);
		expect(cancel?.params).toMatchObject({ requestId: 2 });
	});

	test("a close fails pending calls and marks the client dead", async () => {
		const server = fakeServer((msg) =>
			msg.method === "initialize" ? INIT : undefined,
		);
		const client = await connectMcpClient(server.open, opts());
		const call = client.callTool("echo", {}, new AbortController().signal);
		server.crash("exited with code 1");
		const error = await call.catch((e: unknown) => e);
		expect((error as McpError).code).toBe("mcp.closed");
		expect(client.alive()).toBe(false);
	});

	test("an error answer to initialize fails the connect", async () => {
		const open: OpenTransport = async (h) => ({
			send: async (msg) => {
				if (msg.method === "initialize")
					queueMicrotask(() =>
						h.onMessage({
							jsonrpc: "2.0",
							id: Number(msg.id),
							error: { code: -1, message: "nope" },
						}),
					);
			},
			close: async () => {},
		});
		const error = await connectMcpClient(open, opts()).catch((e: unknown) => e);
		expect((error as McpError).code).toBe("mcp.server");
	});
});

describe("tool mapping (AC-5)", () => {
	test("names are cleaned and capped", () => {
		expect(mcpToolName("gh", "search.code")).toBe("mcp__gh__search_code");
		expect(mcpToolName("s", "x".repeat(100))).toHaveLength(64);
	});

	test("kinds, keys and schema", () => {
		const call = async () => ({ content: [] });
		const write = mcpTool(
			"gh",
			{ name: "create", inputSchema: { type: "object", properties: {} } },
			call,
		);
		expect(write.definition.kind).toBe("execute");
		expect(write.permissionKey({})).toBe("mcp__gh__create");
		expect(write.permissionTarget({})).toBeUndefined();
		const read = mcpTool(
			"gh",
			{ name: "get", annotations: { readOnlyHint: true } },
			call,
		);
		expect(read.definition.kind).toBe("network");
		expect(read.definition.inputSchema).toEqual({
			type: "object",
			additionalProperties: true,
		});
	});

	test("content mapping", () => {
		const out = resultOutcome({
			content: [
				{ type: "text", text: "hi" },
				{ type: "image", mimeType: "image/png", data: "aGk=" },
				{ type: "image", mimeType: "image/tiff", data: "aGk=" },
				{ type: "audio" },
				{ type: "resource", resource: { uri: "x", text: "file body" } },
			],
			isError: true,
		});
		expect(out.isError).toBe(true);
		expect(out.content).toEqual([
			{ type: "text", text: "hi" },
			{ type: "image", mediaType: "image/png", data: "aGk=" },
			{ type: "text", text: "[image content omitted]" },
			{ type: "text", text: "[audio content omitted]" },
			{ type: "text", text: "file body" },
		]);
		expect(resultOutcome({ content: [] }).content).toEqual([
			{ type: "text", text: "(no output)" },
		]);
		expect(
			resultOutcome({ content: [], structuredContent: { a: 1 } }).content,
		).toEqual([{ type: "text", text: '{"a":1}' }]);
	});
});

describe("servers (AC-6, AC-7)", () => {
	test("a failing server beside a good one; name clashes skipped", async () => {
		const good = fakeServer(standard);
		const servers: Record<string, McpServerConfig> = {
			good: { command: "good" },
			bad: { command: "bad" },
			off: { url: "https://example.com/mcp", disabled: true },
		};
		const result = await connectMcpServers({
			servers,
			open: (name) =>
				name === "good"
					? good.open
					: async () => {
							throw new McpError("mcp.start", "Could not start bad: ENOENT");
						},
			client: opts(),
			reserved: ["mcp__good__peek"],
			logger: silentLogger,
		});
		expect(result.tools.map((t) => t.definition.name)).toEqual([
			"mcp__good__echo",
		]);
		expect(result.warnings).toHaveLength(2);
		expect(result.statuses().map((s) => [s.name, s.state, s.tools])).toEqual([
			["good", "connected", 2],
			["bad", "failed", 0],
			["off", "disabled", 0],
		]);
		expect(statusLines(result.statuses())[0]).toBe(
			"good  stdio  connected  2 tools",
		);
		const out = await result.tools[0]?.execute(
			{ x: 1 },
			{
				signal: new AbortController().signal,
				projectRoot: "/p",
				fs: undefined as never,
				ledger: new Map(),
			},
		);
		expect(out?.content).toEqual([{ type: "text", text: '{"x":1}' }]);
	});

	test("a crashed server restarts once on its next call", async () => {
		let opened = 0;
		let latest = fakeServer(standard);
		const result = await connectMcpServers({
			servers: { s: { command: "s" } },
			open: () => async (h) => {
				opened += 1;
				latest = fakeServer(standard);
				return latest.open(h);
			},
			client: opts(),
			reserved: [],
			logger: silentLogger,
		});
		latest.crash("exited with code 1");
		expect(result.statuses()[0]?.state).toBe("crashed");
		const ctx = {
			signal: new AbortController().signal,
			projectRoot: "/p",
			fs: undefined as never,
			ledger: new Map(),
		};
		const out = await result.tools[0]?.execute({}, ctx);
		expect(out?.isError).toBe(false);
		expect(opened).toBe(2);
		expect(result.statuses()[0]?.state).toBe("connected");
	});

	test("no servers: a hint", () => {
		expect(statusLines([])[0]).toContain("mcpServers");
	});
});

const SERVER_SCRIPT = `
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const send = (r) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: r }) + "\\n");
    if (m.method === "initialize") send({ protocolVersion: "2025-06-18", serverInfo: { name: "script" } });
    else if (m.method === "tools/list") send({ tools: [{ name: "add", inputSchema: { type: "object" } }] });
    else if (m.method === "tools/call" && m.params.name === "die") { process.stderr.write("bye"); process.exit(3); }
    else if (m.method === "tools/call") send({ content: [{ type: "text", text: String(m.params.arguments.a + m.params.arguments.b) }] });
  }
});
`;

describe("stdio transport, real child process (AC-3)", () => {
	const dir = mkdtempSync(join(tmpdir(), "pk-mcp-"));
	const script = join(dir, "server.mjs");
	writeFileSync(script, SERVER_SCRIPT);
	const open = () =>
		stdioTransport({
			command: process.execPath,
			args: [script],
			env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
			cwd: dir,
			logger: silentLogger,
			server: "script",
		});
	const realTimer = (fire: () => void, ms: number) => {
		const t = setTimeout(fire, ms);
		return () => clearTimeout(t);
	};

	test("handshake, list and call", async () => {
		const client = await connectMcpClient(open(), {
			...opts(realTimer),
			timeoutMs: 5000,
		});
		expect(client.serverName).toBe("script");
		expect((await client.listTools()).map((t) => t.name)).toEqual(["add"]);
		const result = await client.callTool(
			"add",
			{ a: 2, b: 3 },
			new AbortController().signal,
		);
		expect(result.content[0]?.text).toBe("5");
		await client.close();
		expect(client.alive()).toBe(false);
	});

	test("an exit during a call fails it with mcp.closed", async () => {
		const client = await connectMcpClient(open(), {
			...opts(realTimer),
			timeoutMs: 5000,
		});
		const error = await client
			.callTool("die", {}, new AbortController().signal)
			.catch((e: unknown) => e);
		expect((error as McpError).code).toBe("mcp.closed");
		expect(client.alive()).toBe(false);
	});

	test("a missing command fails to start", async () => {
		const error = await stdioTransport({
			command: join(dir, "missing"),
			args: [],
			env: {},
			cwd: dir,
			logger: silentLogger,
			server: "x",
		})({ onMessage: () => {}, onClose: () => {} }).catch((e: unknown) => e);
		expect((error as McpError).code).toBe("mcp.start");
	});
});

describe("http transport (AC-4)", () => {
	test("JSON and SSE answers, session id kept", async () => {
		const seen: { headers: Record<string, string>; body: string }[] = [];
		const fetch = async (_url: string, init: RequestInit) => {
			const headers = init.headers as Record<string, string>;
			const body = String(init.body ?? "");
			seen.push({ headers, body });
			if (init.method === "DELETE") return new Response(null, { status: 200 });
			const msg = JSON.parse(body) as Msg;
			if (msg.id === undefined) return new Response(null, { status: 202 });
			if (msg.method === "initialize") {
				return new Response(
					JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: INIT }),
					{
						headers: {
							"content-type": "application/json",
							"mcp-session-id": "abc",
						},
					},
				);
			}
			const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "t" }] } })}\n\n`;
			return new Response(sse, {
				headers: { "content-type": "text/event-stream" },
			});
		};
		const client = await connectMcpClient(
			httpTransport({
				url: "https://x.test/mcp",
				headers: { authorization: "Bearer k" },
				fetch,
			}),
			opts(),
		);
		expect((await client.listTools()).map((t) => t.name)).toEqual(["t"]);
		expect(seen[0]?.headers["mcp-session-id"]).toBeUndefined();
		expect(seen[1]?.headers["mcp-session-id"]).toBe("abc");
		expect(seen[1]?.headers.authorization).toBe("Bearer k");
		expect(seen[0]?.headers.accept).toBe("application/json, text/event-stream");
		await client.close();
	});
});
