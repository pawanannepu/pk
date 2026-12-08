/**
 * A least recently used cache holding at most `capacity` entries (capacity is 1 or more).
 * `get` returns undefined for a missing key and marks a found key as most recently used.
 * `set` adds or replaces a value and marks the key most recently used; when that puts the cache
 * over capacity it removes the least recently used key. `size` is the number of entries.
 */
export class LruCache<K, V> {
	readonly capacity: number;
	readonly #entries = new Map<K, V>();

	constructor(capacity: number) {
		this.capacity = capacity;
	}

	get(key: K): V | undefined {
		if (!this.#entries.has(key)) return undefined;
		const value = this.#entries.get(key) as V;
		this.#entries.delete(key);
		this.#entries.set(key, value);
		return value;
	}

	set(key: K, value: V): void {
		this.#entries.delete(key);
		this.#entries.set(key, value);
		if (this.#entries.size > this.capacity) {
			const oldest = this.#entries.keys().next();
			if (oldest.done !== true) this.#entries.delete(oldest.value);
		}
	}

	get size(): number {
		return this.#entries.size;
	}
}
