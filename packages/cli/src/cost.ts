import { join } from "node:path";
import { appendJsonl, type Logger, readJsonlRecords, redact } from "@pk/env";
import {
	type CostBreakdown,
	type CostCall,
	CostRecord,
	type CostRow,
	type CostTotals,
	costBreakdown,
	formatMicroUsd,
	formatTokens,
	MAIN_AGENT_ID,
	type SessionId,
} from "@pk/schema";
import type { SlashCommand } from "@pk/tui";

/** A cost total as text (spec 0021 AC-5): dollars, `unknown`, or `<dollars> + <n> unpriced`. Pure. */
export function costText(cost: CostTotals, calls: number): string {
	if (calls > 0 && cost.unknownCalls === calls) return "unknown";
	const known = formatMicroUsd(cost.knownMicroUsd);
	return cost.unknownCalls === 0
		? known
		: `${known} + ${cost.unknownCalls} unpriced`;
}

/** One breakdown row as a line (spec 0021 AC-4). Pure. */
export function rowLine(row: CostRow): string {
	const cache = [
		...(row.usage.cacheReadTokens > 0
			? [`cache read ${formatTokens(row.usage.cacheReadTokens)}`]
			: []),
		...(row.usage.cacheWriteTokens > 0
			? [`cache write ${formatTokens(row.usage.cacheWriteTokens)}`]
			: []),
	];
	const input = `in ${formatTokens(row.usage.inputTokens)}${cache.length === 0 ? "" : ` (${cache.join(", ")})`}`;
	const calls = `${row.calls} ${row.calls === 1 ? "call" : "calls"}`;
	return `${row.label}  ${calls}  ${input}  out ${formatTokens(row.usage.outputTokens)}  ${costText(row.cost, row.calls)}`;
}

/** A titled section of `/cost`. Pure. */
export function sectionLines(
	title: string,
	breakdown: CostBreakdown,
): readonly string[] {
	if (breakdown.total.calls === 0) return [title, "  No model calls."];
	return [
		title,
		...breakdown.rows.map((row) => `  ${rowLine(row)}`),
		`  ${rowLine(breakdown.total)}`,
	];
}

/** Ledger calls in a window, and how many lines did not parse. */
export interface LedgerWindow {
	readonly project: readonly CostCall[];
	readonly all: readonly CostCall[];
	readonly skipped: number;
}

const DAY_MS = 86_400_000;

/** The month file of a time: `<dir>/<YYYY-MM>.jsonl`, the UTC month (spec 0002). Pure. */
export function monthFile(dir: string, at: Date): string {
	return join(dir, `${at.toISOString().slice(0, 7)}.jsonl`);
}

/** The month files that cover the last `days` days, oldest first. Pure. */
export function monthFiles(
	dir: string,
	nowMs: number,
	days = 30,
): readonly string[] {
	const first = new Date(nowMs - days * DAY_MS);
	const files: string[] = [];
	let year = first.getUTCFullYear();
	let month = first.getUTCMonth();
	const end = new Date(nowMs);
	while (
		year < end.getUTCFullYear() ||
		(year === end.getUTCFullYear() && month <= end.getUTCMonth())
	) {
		files.push(monthFile(dir, new Date(Date.UTC(year, month, 1))));
		month += 1;
		if (month === 12) {
			month = 0;
			year += 1;
		}
	}
	return files;
}

/** Parses cost records and keeps the last `days` days, for this project and for all (spec 0021 AC-4). Pure. */
export function ledgerWindow(
	text: string,
	project: string,
	nowMs: number,
	days = 30,
): LedgerWindow {
	const read = readJsonlRecords(text, CostRecord);
	const since = nowMs - days * DAY_MS;
	const recent = read.records.filter(
		(record) => Date.parse(record.at) >= since,
	);
	const call = (record: CostRecord): CostCall => ({
		model: record.model,
		usage: record.usage,
		cost: record.cost,
	});
	return {
		project: recent.filter((record) => record.project === project).map(call),
		all: recent.map(call),
		skipped: read.skipped,
	};
}

/**
 * The cost record writer (spec 0021 AC-3, spec 0023 AC-9): appends each call to its month file with
 * the session id, redacted, warning once per session when a write fails.
 */
export function createUsageLedger(options: {
	/** `<state>/costs`. */
	readonly dir: string;
	readonly project: string;
	readonly sessionId: () => SessionId;
	readonly now: () => Date;
	readonly logger: Logger;
	readonly append?: typeof appendJsonl;
}): (call: CostCall) => void {
	const append = options.append ?? appendJsonl;
	let warned = false;
	let chain: Promise<void> = Promise.resolve();
	return (call) => {
		const at = options.now();
		const record: CostRecord = {
			v: 1,
			at: at.toISOString(),
			sessionId: options.sessionId(),
			agentId: MAIN_AGENT_ID,
			...call,
			project: options.project,
		};
		const path = monthFile(options.dir, at);
		chain = chain
			.then(() => append(path, redact(record), { mode: 0o600, dirMode: 0o700 }))
			.catch((error: unknown) => {
				if (warned) return;
				warned = true;
				options.logger.warn("usage ledger write failed", {
					path,
					error: error instanceof Error ? error.message : String(error),
				});
			});
	};
}

/** What `/cost` reads. */
export interface CostCommandDeps {
	/** `<state>/costs`. */
	readonly dir: string;
	readonly project: string;
	readonly read: (path: string) => Promise<string | undefined>;
	readonly now: () => number;
}

/** `/cost`: this session, this project and all projects over 30 days (spec 0021 AC-4). */
export function costCommand(deps: CostCommandDeps): SlashCommand {
	return {
		name: "cost",
		description: "show tokens and cost by model, for this session and 30 days",
		source: "pk",
		async run(_args, ctx) {
			const session = ctx.session.costReport?.() ?? costBreakdown([]);
			const nowMs = deps.now();
			const texts = await Promise.all(
				monthFiles(deps.dir, nowMs).map(async (path) => {
					try {
						return (await deps.read(path)) ?? "";
					} catch {
						return "";
					}
				}),
			);
			const window = ledgerWindow(texts.join("\n"), deps.project, nowMs);
			ctx.print("Cost", [
				...sectionLines("This session", session),
				...sectionLines(
					"This project, last 30 days",
					costBreakdown(window.project),
				),
				...sectionLines(
					"All projects, last 30 days",
					costBreakdown(window.all),
				),
				...(window.skipped === 0
					? []
					: [
							`${window.skipped} cost records could not be read and were skipped.`,
						]),
			]);
		},
	};
}
