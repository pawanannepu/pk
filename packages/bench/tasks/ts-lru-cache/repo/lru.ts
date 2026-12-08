/**
 * A least recently used cache holding at most `capacity` entries (capacity is 1 or more).
 * `get` returns undefined for a missing key and marks a found key as most recently used.
 * `set` adds or replaces a value and marks the key most recently used; when that puts the cache
 * over capacity it removes the least recently used key. `size` is the number of entries.
 */
export class LruCache<K, V> {
	readonly capacity: number;

	constructor(capacity: number) {
		this.capacity = capacity;
	}

	get(key: K): V | undefined {
		throw new Error(`not implemented: ${String(key)}`);
	}

	set(key: K, value: V): void {
		throw new Error(`not implemented: ${String(key)} ${String(value)}`);
	}

	get size(): number {
		throw new Error("not implemented");
	}
}
