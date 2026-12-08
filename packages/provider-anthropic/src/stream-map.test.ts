import { describe, expect, test } from "bun:test";
import { checkStreamOrder, type ProviderStreamEvent } from "@pk/schema";
import type { StreamEvent } from "./event.ts";
import {
	finish,
	INITIAL_STATE,
	type MapperState,
	mapEvent,
	toStopReason,
} from "./stream-map.ts";
import { counterIds } from "./test-support.ts";

/** Folds events through the mapper and `finish`, as the adapter does. */
function run(events: readonly StreamEvent[]) {
	const newId = counterIds();
	let state: MapperState = INITIAL_STATE;
	const out: ProviderStreamEvent[] = [];
	for (const event of events) {
		const step = mapEvent(state, event, newId);
		state = step.state;
		out.push(...step.events);
	}
	return { out, done: finish(state) };
}

const START: StreamEvent = {
	type: "message_start",
	message: { usage: { input_tokens: 3 } },
};
const STOP: StreamEvent = { type: "message_stop" };

describe("stop reasons (AC-4)", () => {
	test("end_turn and stop_sequence are end_turn; tool_use, max_tokens and refusal keep their names; the rest is other", () => {
		expect(toStopReason("end_turn")).toBe("end_turn");
		expect(toStopReason("stop_sequence")).toBe("end_turn");
		expect(toStopReason("tool_use")).toBe("tool_use");
		expect(toStopReason("max_tokens")).toBe("max_tokens");
		expect(toStopReason("refusal")).toBe("refusal");
		expect(toStopReason("pause_turn")).toBe("other");
		expect(toStopReason("model_context_window_exceeded")).toBe("other");
		expect(toStopReason(undefined)).toBe("other");
	});
});

describe("the pure mapper (AC-4)", () => {
	test("no message_stop is a truncated failure", () => {
		expect(run([START]).done).toEqual({ failure: { kind: "truncated" } });
	});

	test("no message_start means no usage event", () => {
		const { done } = run([
			{ type: "message_delta", delta: { stop_reason: "end_turn" } },
			STOP,
		]);
		expect(done).toEqual({ events: [{ type: "stop", reason: "end_turn" }] });
	});

	test("a signature split over two deltas is replayed whole, once, at the block stop", () => {
		const { out } = run([
			START,
			{
				type: "content_block_start",
				index: 0,
				content_block: { type: "thinking", thinking: "", signature: "" },
			},
			{
				type: "content_block_delta",
				index: 0,
				delta: { type: "signature_delta", signature: "abc" },
			},
			{
				type: "content_block_delta",
				index: 0,
				delta: { type: "signature_delta", signature: "def" },
			},
			{ type: "content_block_stop", index: 0 },
		]);
		expect(out).toEqual([{ type: "reasoning_replay", data: "abcdef" }]);
	});

	test("a tool_use with its whole input in the start event and no deltas keeps that input", () => {
		const { out, done } = run([
			START,
			{
				type: "content_block_start",
				index: 0,
				content_block: {
					type: "tool_use",
					id: "toolu_1",
					name: "read_file",
					input: { path: "x" },
				},
			},
			{ type: "content_block_stop", index: 0 },
			{ type: "message_delta", delta: { stop_reason: "tool_use" } },
			STOP,
		]);
		expect(out.at(-1)).toMatchObject({
			type: "tool_call_end",
			input: { path: "x" },
		});
		const all = "events" in done ? [...out, ...done.events] : out;
		expect(checkStreamOrder(all)).toEqual([]);
	});

	test("server tool blocks and unknown deltas give nothing", () => {
		const { out } = run([
			START,
			{
				type: "content_block_start",
				index: 0,
				content_block: {
					type: "server_tool_use",
					id: "srvtoolu_1",
					name: "web_search",
				},
			},
			{
				type: "content_block_delta",
				index: 0,
				delta: { type: "citations_delta" },
			},
			{ type: "content_block_stop", index: 0 },
		]);
		expect(out).toEqual([]);
	});
});
