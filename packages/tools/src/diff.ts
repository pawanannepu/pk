/** One line operation of a diff: kept, removed from `a`, or added from `b`. */
export interface DiffOp {
	readonly kind: "keep" | "remove" | "add";
	readonly line: string;
}

/** Past this many edits the diff gives up on a minimal script and replaces everything (spec 0007). */
export const DIFF_MAX_EDITS = 4000;

/**
 * A line diff of `a` to `b` by Myers' O(ND) algorithm, with common head and tail trimmed first.
 * When the edit distance passes `maxEdits`, the middle is reported as removed then added. Pure.
 */
export function lineDiff(
	a: readonly string[],
	b: readonly string[],
	maxEdits = DIFF_MAX_EDITS,
): readonly DiffOp[] {
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (
		tail < a.length - head &&
		tail < b.length - head &&
		a[a.length - 1 - tail] === b[b.length - 1 - tail]
	)
		tail++;
	const keep = (lines: readonly string[]): DiffOp[] =>
		lines.map((line) => ({ kind: "keep", line }));
	const midA = a.slice(head, a.length - tail);
	const midB = b.slice(head, b.length - tail);
	return [
		...keep(a.slice(0, head)),
		...myers(midA, midB, maxEdits),
		...keep(a.slice(a.length - tail)),
	];
}

function myers(
	a: readonly string[],
	b: readonly string[],
	maxEdits: number,
): DiffOp[] {
	const n = a.length;
	const m = b.length;
	const replaceAll = (): DiffOp[] => [
		...a.map((line): DiffOp => ({ kind: "remove", line })),
		...b.map((line): DiffOp => ({ kind: "add", line })),
	];
	if (n === 0 || m === 0) return replaceAll();
	const max = Math.min(n + m, maxEdits);
	const offset = max + 1;
	let v = new Int32Array(2 * max + 3);
	const trace: Int32Array[] = [];
	let found = -1;
	for (let d = 0; d <= max; d++) {
		trace.push(v.slice());
		const next = v.slice();
		for (let k = -d; k <= d; k += 2) {
			const down =
				k === -d ||
				(k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0));
			let x = down ? (v[offset + k + 1] ?? 0) : (v[offset + k - 1] ?? 0) + 1;
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			next[offset + k] = x;
			if (x >= n && y >= m) {
				found = d;
				break;
			}
		}
		v = next;
		if (found >= 0) {
			trace.push(v.slice());
			break;
		}
	}
	if (found < 0) return replaceAll();

	// Walk back through the saved frontiers to recover the script.
	const ops: DiffOp[] = [];
	let x = n;
	let y = m;
	for (let d = found; d > 0; d--) {
		const prev = trace[d] ?? new Int32Array(0);
		const k = x - y;
		const down =
			k === -d ||
			(k !== d && (prev[offset + k - 1] ?? 0) < (prev[offset + k + 1] ?? 0));
		const prevK = down ? k + 1 : k - 1;
		const prevX = prev[offset + prevK] ?? 0;
		const prevY = prevX - prevK;
		while (x > prevX && y > prevY) {
			ops.push({ kind: "keep", line: a[x - 1] ?? "" });
			x--;
			y--;
		}
		if (down) ops.push({ kind: "add", line: b[y - 1] ?? "" });
		else ops.push({ kind: "remove", line: a[x - 1] ?? "" });
		x = prevX;
		y = prevY;
	}
	while (x > 0 && y > 0) {
		ops.push({ kind: "keep", line: a[x - 1] ?? "" });
		x--;
		y--;
	}
	return ops.reverse();
}

/** A unified patch and its line counts. */
export interface Patch {
	readonly text: string;
	readonly added: number;
	readonly removed: number;
}

/** Options for `unifiedPatch`. */
export interface PatchOptions {
	/** Context lines around each change. Default 3. */
	readonly context?: number;
	/** The file did not exist before: the old header reads `/dev/null`. */
	readonly created?: boolean;
}

/**
 * The unified patch (`diff -u` format) turning `before` into `after` for `path`, with `--- a/` and
 * `+++ b/` headers. Only `+`, `-` and space prefixes, so it reads as plain text (spec 0007 AC-10).
 * An unchanged file gives an empty `text`. Pure.
 */
export function unifiedPatch(
	path: string,
	before: readonly string[],
	after: readonly string[],
	options: PatchOptions = {},
): Patch {
	const context = options.context ?? 3;
	const ops = lineDiff(before, after);
	const added = ops.filter((op) => op.kind === "add").length;
	const removed = ops.filter((op) => op.kind === "remove").length;
	if (added === 0 && removed === 0) return { text: "", added, removed };

	// Line numbers of each op in a and b, from 1.
	const positions: { a: number; b: number }[] = [];
	let ia = 1;
	let ib = 1;
	for (const op of ops) {
		positions.push({ a: ia, b: ib });
		if (op.kind !== "add") ia++;
		if (op.kind !== "remove") ib++;
	}
	const changed = ops
		.map((op, i) => (op.kind === "keep" ? -1 : i))
		.filter((i) => i >= 0);
	// Group changes whose context windows touch.
	const groups: { from: number; to: number }[] = [];
	for (const i of changed) {
		const from = Math.max(0, i - context);
		const to = Math.min(ops.length - 1, i + context);
		const last = groups.at(-1);
		if (last !== undefined && from <= last.to + 1)
			last.to = Math.max(last.to, to);
		else groups.push({ from, to });
	}
	const lines = [
		options.created === true ? "--- /dev/null" : `--- a/${path}`,
		`+++ b/${path}`,
	];
	for (const group of groups) {
		const slice = ops.slice(group.from, group.to + 1);
		const start = positions[group.from] ?? { a: 1, b: 1 };
		const oldCount = slice.filter((op) => op.kind !== "add").length;
		const newCount = slice.filter((op) => op.kind !== "remove").length;
		const oldStart = oldCount === 0 ? start.a - 1 : start.a;
		const newStart = newCount === 0 ? start.b - 1 : start.b;
		lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
		for (const op of slice) {
			const sign = op.kind === "keep" ? " " : op.kind === "add" ? "+" : "-";
			lines.push(`${sign}${op.line}`);
		}
	}
	return { text: `${lines.join("\n")}\n`, added, removed };
}
