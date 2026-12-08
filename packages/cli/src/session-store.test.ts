import { describe, expect, test } from "bun:test";
import type { RestoreInput } from "@pk/agent";
import { createIdFactory, sha256Hex, silentLogger } from "@pk/env";
import {
	type AgentEvent,
	MAIN_AGENT_ID,
	type Message,
	type ModelRef,
	type ModelRole,
	type NewId,
	SessionId,
} from "@pk/schema";
import {
	createSessionWriter,
	cutText,
	listSessions,
	loadSession,
	type ResumeNotice,
	resumeSession,
	type SessionFiles,
	sessionOptions,
} from "./session-store.ts";

const DIR = "/state/sessions/proj-1234abcd";
const MODEL = { provider: "anthropic", model: "claude-opus-5-5" };
const SECRET = "sk-test-0123456789abcdefghijklmnop";

function memoryFiles() {
	const text = new Map<string, string>();
	const bytes = new Map<string, Uint8Array>();
	const files: SessionFiles = {
		append: async (path, record) => {
			text.set(path, `${text.get(path) ?? ""}${JSON.stringify(record)}\n`);
		},
		writeBlob: async (path, data) => {
			bytes.set(path, data);
		},
		readText: async (path) => text.get(path),
		readBytes: async (path) => bytes.get(path),
		list: async (dir) =>
			[...text.keys()]
				.filter((p) => p.startsWith(`${dir}/`) && p.endsWith(".jsonl"))
				.map((p) => p.slice(dir.length + 1)),
	};
	return { files, text, bytes };
}

function ids(): NewId {
	let n = 0;
	return createIdFactory({
		now: () => 1_765_000_000_000,
		randomBytes: (size) => {
			n += 1;
			return new Uint8Array(size).fill(n);
		},
	});
}

let seq = 0;
let clock = Date.parse("2026-12-08T10:00:00.000Z");
const at = () => {
	clock += 1000;
	return new Date(clock).toISOString();
};
const ev = (body: Record<string, unknown>): AgentEvent =>
	({ seq: seq++, at: at(), agentId: MAIN_AGENT_ID, ...body }) as AgentEvent;

const userMessage = (newId: NewId, text: string, image = false): Message => ({
	id: newId("msg"),
	role: "user",
	at: at(),
	content: [
		{ type: "text", text },
		...(image
			? [
					{
						type: "image" as const,
						mediaType: "image/png" as const,
						data: Buffer.from("png-bytes").toString("base64"),
					},
				]
			: []),
	],
});

const writerFor = (files: SessionFiles, newId: NewId) =>
	createSessionWriter({
		dir: DIR,
		cwd: "/work/proj",
		projectRoot: "/work/proj",
		pkVersion: "0.1.0",
		model: MODEL,
		newId,
		now: () => new Date(clock),
		sha256: sha256Hex,
		files,
		secrets: () => [SECRET],
		logger: silentLogger,
	});

describe("session writer (spec 0023 AC-3, AC-4)", () => {
	test("nothing is written until a record; then the header, records and blobs, redacted", async () => {
		const { files, text, bytes } = memoryFiles();
		const newId = ids();
		const writer = writerFor(files, newId);
		writer.record(ev({ type: "notice", level: "info", code: "x", text: "hi" }));
		await writer.flush();
		expect(text.size).toBe(0);
		writer.record(
			ev({
				type: "message",
				message: userMessage(newId, `key ${SECRET}`, true),
			}),
		);
		writer.record(
			ev({ type: "todo_update", todos: [{ content: "a", status: "pending" }] }),
		);
		await writer.flush();
		const path = `${DIR}/${writer.sessionId()}.jsonl`;
		const lines = (text.get(path) ?? "")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l));
		expect(lines.map((l) => l.type)).toEqual(["header", "message", "todo"]);
		expect(lines[0]).toMatchObject({ v: 1, model: MODEL, cwd: "/work/proj" });
		expect(text.get(path)).not.toContain(SECRET);
		expect([...bytes.keys()][0]).toStartWith(`${DIR}/blobs/`);
	});

	test("cleared starts a new file; linkNext names the parent; the header has the current model", async () => {
		const { files, text } = memoryFiles();
		const newId = ids();
		const writer = writerFor(files, newId);
		writer.record(ev({ type: "message", message: userMessage(newId, "one") }));
		const first = writer.sessionId();
		const other: ModelRef = { provider: "openai", model: "gpt-x" };
		writer.record(ev({ type: "model_change", role: "main", model: other }));
		writer.linkNext(first);
		writer.record(ev({ type: "cleared" }));
		const second = writer.sessionId();
		expect(second).not.toBe(first);
		writer.record(ev({ type: "message", message: userMessage(newId, "two") }));
		await writer.flush();
		const header = JSON.parse(
			(text.get(`${DIR}/${second}.jsonl`) ?? "").split("\n")[0] ?? "",
		);
		expect(header).toMatchObject({ parentSessionId: first, model: other });
	});
});

describe("list, load and resume (spec 0023 AC-5, AC-6)", () => {
	test("newest first, parents hidden, bad files skipped; resume restores context, todos and model", async () => {
		const { files, text } = memoryFiles();
		const newId = ids();
		const writer = writerFor(files, newId);
		writer.record(
			ev({ type: "message", message: userMessage(newId, "first session") }),
		);
		writer.record(
			ev({
				type: "todo_update",
				todos: [{ content: "open", status: "in_progress" }],
			}),
		);
		const first = writer.sessionId();
		writer.record(ev({ type: "cleared" }));
		writer.record(
			ev({
				type: "message",
				message: userMessage(newId, `second ${"x".repeat(80)}`),
			}),
		);
		await writer.flush();
		text.set(`${DIR}/broken.jsonl`, "not a session\n");

		const listed = await listSessions(DIR, files);
		expect(listed.map((s) => s.title)).toEqual([
			cutText(`second ${"x".repeat(80)}`, 60),
			"first session",
		]);
		expect(listed[0]?.title.length).toBe(60);
		expect(sessionOptions(listed)[1]?.detail).toContain("1 messages");

		const state = await loadSession(`${DIR}/${first}.jsonl`, files, (p) =>
			newId(p),
		);
		expect(state.transcript.length).toBe(1);

		const calls: string[] = [];
		const restored: RestoreInput[] = [];
		const notices = await resumeSession(
			{ id: first, path: `${DIR}/${first}.jsonl` },
			{
				session: {
					setModel: (role: ModelRole, ref: ModelRef) => {
						calls.push(`${role}:${ref.provider}/${ref.model}`);
						return true;
					},
					restore: (input) => {
						restored.push(input);
						return true;
					},
					notify: () => {},
				},
				writer: { linkNext: (id) => calls.push(`link:${id}`) },
				files,
				newId,
				keepModel: false,
			},
		);
		expect(calls).toEqual(["main:anthropic/claude-opus-5-5", `link:${first}`]);
		expect(restored[0]?.todos).toEqual([
			{ content: "open", status: "in_progress" },
		]);
		expect(restored[0]?.messages.length).toBe(1);
		expect(notices[0]?.text).toStartWith("Resumed session from 2026-12-08");

		// The resumed file names `first` as its parent, so the list hides `first`.
		writer.linkNext(first);
		writer.record(ev({ type: "cleared" }));
		writer.record(
			ev({ type: "message", message: userMessage(newId, "continued") }),
		);
		await writer.flush();
		const after = await listSessions(DIR, files);
		expect(after.map((s) => s.id)).not.toContain(first);
	});

	test("a model that does not resolve keeps the current one, with a warning", async () => {
		const { files } = memoryFiles();
		const newId = ids();
		const writer = writerFor(files, newId);
		writer.record(ev({ type: "message", message: userMessage(newId, "q") }));
		await writer.flush();
		const id = writer.sessionId();
		const notices: readonly ResumeNotice[] = await resumeSession(
			{ id, path: `${DIR}/${id}.jsonl` },
			{
				session: {
					setModel: () => {
						throw new Error("no provider");
					},
					restore: () => true,
					notify: () => {},
				},
				writer: { linkNext: () => {} },
				files,
				newId,
				keepModel: false,
			},
		);
		expect(notices.map((n) => n.level)).toEqual(["info", "warning"]);
		expect(SessionId.safeParse(id).success).toBe(true);
	});
});

describe("compaction round trip (spec 0024 AC-6)", () => {
	test("the summary message and compaction record fold back to summary plus tail", async () => {
		const { files } = memoryFiles();
		const newId = ids();
		const writer = writerFor(files, newId);
		const old = userMessage(newId, "old question");
		const latest = userMessage(newId, "latest question");
		const summary = userMessage(
			newId,
			"[Summary of the earlier conversation]\n\nS",
		);
		writer.record(ev({ type: "message", message: old }));
		writer.record(ev({ type: "message", message: latest }));
		writer.record(
			ev({
				type: "compaction",
				summary,
				replacesThrough: old.id,
				replaced: 1,
				trigger: "manual",
			}),
		);
		await writer.flush();
		const state = await loadSession(
			`${DIR}/${writer.sessionId()}.jsonl`,
			files,
			(p) => newId(p),
		);
		expect(state.context.map((m) => m.id)).toEqual([summary.id, latest.id]);
		expect(state.transcript.length).toBe(3);
	});
});
