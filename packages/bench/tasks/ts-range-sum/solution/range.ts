/** Sums the whole numbers from `from` to `to`, both included. Returns 0 when `from` > `to`. */
export function rangeSum(from: number, to: number): number {
	let total = 0;
	for (let i = from; i <= to; i++) total += i;
	return total;
}
