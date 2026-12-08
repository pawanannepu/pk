import { formatModelRef, type ModelRef } from "./primitives.ts";
import {
	type Cost,
	type CostTotals,
	sumCosts,
	sumUsage,
	type Usage,
} from "./provider.ts";

/** One model call's model, tokens and cost: what a `usage` event carries. */
export interface CostCall {
	readonly model: ModelRef;
	readonly usage: Usage;
	readonly cost: Cost;
}

/** The calls of one model, summed. */
export interface CostRow {
	/** `provider/model`, or `total` for the total row. */
	readonly label: string;
	readonly calls: number;
	readonly usage: Usage;
	readonly cost: CostTotals;
}

/** Calls grouped by model in first seen order, plus the total over all of them. */
export interface CostBreakdown {
	readonly rows: readonly CostRow[];
	readonly total: CostRow;
}

const rowOf = (label: string, calls: readonly CostCall[]): CostRow => ({
	label,
	calls: calls.length,
	usage: sumUsage(calls.map((call) => call.usage)),
	cost: sumCosts(calls.map((call) => call.cost)),
});

/** Groups calls by `provider/model` and sums tokens and costs (spec 0021 AC-1). Pure. */
export function costBreakdown(calls: readonly CostCall[]): CostBreakdown {
	const labels = [...new Set(calls.map((call) => formatModelRef(call.model)))];
	return {
		rows: labels.map((label) =>
			rowOf(
				label,
				calls.filter((call) => formatModelRef(call.model) === label),
			),
		),
		total: rowOf("total", calls),
	};
}
