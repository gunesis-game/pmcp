import type { ConcurrencyStore } from "./ConcurrencyStore.ts";

/** Single-process implementation. Active slots never expire or get evicted. */
export class MemoryConcurrencyStore implements ConcurrencyStore {
  readonly #active = new Map<string, number>();
  readonly #capacity: number;

  constructor(capacity = 10000) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error("Invalid concurrency capacity.");
    this.#capacity = capacity;
  }

  async acquire(scopes: readonly { key: string; limit: number }[]) {
    const keys = new Set<string>();
    let missing = 0;
    for (const scope of scopes) {
      if (keys.has(scope.key) || !Number.isSafeInteger(scope.limit) || scope.limit < 1) {
        throw new Error("Invalid concurrency scope.");
      }
      keys.add(scope.key);
      const count = this.#active.get(scope.key) ?? 0;
      if (count >= scope.limit) return undefined;
      if (count === 0) missing++;
    }
    if (this.#active.size + missing > this.#capacity) return undefined;
    for (const key of keys) this.#active.set(key, (this.#active.get(key) ?? 0) + 1);
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      for (const key of keys) {
        const count = this.#active.get(key)!;
        if (count === 1) this.#active.delete(key);
        else this.#active.set(key, count - 1);
      }
    };
  }
}
