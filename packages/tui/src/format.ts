import { formatMicroUsd } from "@pk/schema";

// Defined in @pk/schema so `cli` can use them without loading this package (and OpenTUI's native
// library) before the native library home exec (spec 0001, "Native library home").
export { formatMicroUsd, formatTokens } from "@pk/schema";

const oneDecimal = (value: number): string =>
	(Math.round(value * 10) / 10).toFixed(1);

/** Bytes in 1024 steps: `512 B` (whole), `2.1 KB`, `1.4 MB` (one decimal). */
export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024 - 52) return `${oneDecimal(bytes / 1024)} KB`;
	return `${oneDecimal(bytes / (1024 * 1024))} MB`;
}

/** A duration: `0.2s` under 10 s (one decimal), `14s` under a minute, `1m 05s` after. */
export function formatDuration(ms: number): string {
	const safe = Math.max(0, ms);
	if (safe < 9_950) return `${oneDecimal(safe / 1000)}s`;
	const seconds = Math.round(safe / 1000);
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** The cost figure the footer and COST panel show: `—` before any priced call, plus `+n unpriced`. */
export function formatCost(
	cost: {
		readonly knownMicroUsd: number;
		readonly pricedCalls: number;
		readonly unknownCalls: number;
	},
	dash: string,
): string {
	const figure =
		cost.pricedCalls === 0 ? dash : formatMicroUsd(cost.knownMicroUsd);
	return cost.unknownCalls > 0
		? `${figure} +${cost.unknownCalls} unpriced`
		: figure;
}
