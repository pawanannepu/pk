import { CostTotals, HeadlessStatus, sumUsage, Usage } from "@pk/schema";
import { z } from "zod";

/** How one run ended: a headless status, or the harness failing to read pk's output. */
export const RunStatus = z.union([HeadlessStatus, z.literal("harness_error")]);
/** How one run ended. */
export type RunStatus = z.infer<typeof RunStatus>;

/** One run of one task under one configuration (spec 0026 AC-5). */
export const RunRecord = z.strictObject({
	config: z.string(),
	task: z.string(),
	repeat: z.number().int().min(1),
	status: RunStatus,
	passed: z.boolean(),
	turns: z.number().int().min(0),
	cost: CostTotals,
	usage: Usage,
	durationMs: z.number().min(0),
	checkOutput: z.string(),
	error: z.string().optional(),
});
/** One run's record. */
export type RunRecord = z.infer<typeof RunRecord>;

/** One configuration's numbers (spec 0026 AC-5). */
export const ConfigSummary = z.strictObject({
	config: z.string(),
	runs: z.number().int().min(0),
	passed: z.number().int().min(0),
	passRate: z.number(),
	/** The standard deviation of each repeat's pass rate over the tasks. */
	passRateStdDev: z.number(),
	/** Over priced runs only; `unpricedRuns` counts the rest. */
	meanCostMicroUsd: z.number().optional(),
	unpricedRuns: z.number().int().min(0),
	meanTurns: z.number(),
	meanDurationMs: z.number(),
	usage: Usage,
});
/** One configuration's numbers. */
export type ConfigSummary = z.infer<typeof ConfigSummary>;

/** A bench report file. */
export const BenchReport = z.strictObject({
	v: z.literal(1),
	at: z.string(),
	runs: z.array(RunRecord),
	summary: z.array(ConfigSummary),
});
/** A bench report file. */
export type BenchReport = z.infer<typeof BenchReport>;

const mean = (values: readonly number[]): number =>
	values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

const stdDev = (values: readonly number[]): number => {
	if (values.length < 2) return 0;
	const m = mean(values);
	return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
};

const isPriced = (r: RunRecord): boolean =>
	r.status !== "harness_error" && r.cost.unknownCalls === 0;

/** Per configuration, in first seen order (spec 0026 AC-5). Pure. */
export function summarize(
	records: readonly RunRecord[],
): readonly ConfigSummary[] {
	const configs = [...new Set(records.map((r) => r.config))];
	return configs.map((config) => {
		const runs = records.filter((r) => r.config === config);
		const repeats = [...new Set(runs.map((r) => r.repeat))];
		const perRepeat = repeats.map((repeat) => {
			const these = runs.filter((r) => r.repeat === repeat);
			return these.filter((r) => r.passed).length / these.length;
		});
		const priced = runs.filter(isPriced);
		const passed = runs.filter((r) => r.passed).length;
		return {
			config,
			runs: runs.length,
			passed,
			passRate: runs.length === 0 ? 0 : passed / runs.length,
			passRateStdDev: stdDev(perRepeat),
			...(priced.length === 0
				? {}
				: {
						meanCostMicroUsd: mean(priced.map((r) => r.cost.knownMicroUsd)),
					}),
			unpricedRuns: runs.length - priced.length,
			meanTurns: mean(runs.map((r) => r.turns)),
			meanDurationMs: mean(runs.map((r) => r.durationMs)),
			usage: sumUsage(runs.map((r) => r.usage)),
		};
	});
}

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
const usd = (micro: number): string => `$${(micro / 1_000_000).toFixed(4)}`;
const usdOrUnknown = (micro: number | undefined): string =>
	micro === undefined ? "unknown" : usd(micro);

/** The summary as a plain text table. Pure. */
export function summaryTable(summary: readonly ConfigSummary[]): string {
	const rows: readonly (readonly string[])[] = [
		[
			"config",
			"pass",
			"sd",
			"runs",
			"mean cost",
			"unpriced",
			"turns",
			"seconds",
		],
		...summary.map((s) => [
			s.config,
			pct(s.passRate),
			pct(s.passRateStdDev),
			String(s.runs),
			usdOrUnknown(s.meanCostMicroUsd),
			String(s.unpricedRuns),
			s.meanTurns.toFixed(1),
			(s.meanDurationMs / 1000).toFixed(1),
		]),
	];
	const header = rows[0] ?? [];
	const widths = header.map((_, i) =>
		Math.max(...rows.map((row) => (row[i] ?? "").length)),
	);
	return `${rows
		.map((row) =>
			row
				.map((cell, i) => cell.padEnd(widths[i] ?? 0))
				.join("  ")
				.trimEnd(),
		)
		.join("\n")}\n`;
}

const signed = (n: number, format: (n: number) => string): string =>
	`${n >= 0 ? "+" : "-"}${format(Math.abs(n))}`;

/** Two reports side by side per configuration name (spec 0026 AC-6). Pure. */
export function compareReports(a: BenchReport, b: BenchReport): string {
	const names = [
		...new Set([
			...a.summary.map((s) => s.config),
			...b.summary.map((s) => s.config),
		]),
	];
	const lines = names.map((name) => {
		const before = a.summary.find((s) => s.config === name);
		const after = b.summary.find((s) => s.config === name);
		if (before === undefined) {
			return `${name}: added (pass ${pct(after?.passRate ?? 0)})`;
		}
		if (after === undefined) {
			return `${name}: removed (was pass ${pct(before.passRate)})`;
		}
		const cost =
			before.meanCostMicroUsd === undefined ||
			after.meanCostMicroUsd === undefined
				? "cost unknown"
				: `cost ${usd(before.meanCostMicroUsd)} -> ${usd(after.meanCostMicroUsd)} (${signed(after.meanCostMicroUsd - before.meanCostMicroUsd, usd)})`;
		return `${name}: pass ${pct(before.passRate)} -> ${pct(after.passRate)} (${signed(after.passRate - before.passRate, pct)}), ${cost}, turns ${before.meanTurns.toFixed(1)} -> ${after.meanTurns.toFixed(1)} (${signed(after.meanTurns - before.meanTurns, (n) => n.toFixed(1))})`;
	});
	return `${lines.join("\n")}\n`;
}
