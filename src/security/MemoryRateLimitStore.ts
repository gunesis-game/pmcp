import type { RateLimitBucket, RateLimitDecision, RateLimitStore } from "./RateLimitStore.ts";

type Counter = { count: number; expires: number };

/** Bounded, process-local fixed windows. Not a distributed production store. */
export class MemoryRateLimitStore implements RateLimitStore {
  readonly #counters = new Map<string, Counter>();
  readonly #capacity: number;
  readonly #clock: () => number;

  constructor(capacity = 10000, clock = () => performance.now()) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error("Invalid rate-limit capacity.");
    this.#capacity = capacity;
    this.#clock = clock;
  }

  async consume(buckets: readonly RateLimitBucket[]): Promise<RateLimitDecision> {
    const now = this.#clock();
    let retryMs = 0;
    let missing = 0;
    const keys = new Set<string>();
    for (const bucket of buckets) {
      if (keys.has(bucket.key) || !Number.isSafeInteger(bucket.limit) || bucket.limit < 1 ||
          !Number.isSafeInteger(bucket.windowMs) || bucket.windowMs < 1) throw new Error("Invalid rate-limit bucket.");
      keys.add(bucket.key);
      const counter = this.#counters.get(bucket.key);
      if (!counter || counter.expires <= now) {
        if (counter) this.#counters.delete(bucket.key);
        missing++;
      } else if (counter.count >= bucket.limit) {
        retryMs = Math.max(retryMs, counter.expires - now);
      }
    }
    if (retryMs > 0) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)) };
    if (this.#counters.size + missing > this.#capacity) {
      for (const [key, counter] of this.#counters) {
        if (counter.expires <= now) this.#counters.delete(key);
      }
      // Never evict an active counter: rotating identities must not reset limits.
      if (this.#counters.size + missing > this.#capacity) {
        return { allowed: false, retryAfterSeconds: 60 };
      }
    }
    for (const bucket of buckets) {
      const counter = this.#counters.get(bucket.key);
      if (counter) counter.count++;
      else this.#counters.set(bucket.key, { count: 1, expires: now + bucket.windowMs });
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
