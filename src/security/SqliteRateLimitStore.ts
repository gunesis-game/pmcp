import { DatabaseSync } from "node:sqlite";
import type { RateLimitBucket, RateLimitDecision, RateLimitStore } from "./RateLimitStore.ts";

/** Local temporary security state. All connections must use the same policy and capacity. */
export class SqliteRateLimitStore implements RateLimitStore {
  readonly #db: DatabaseSync;
  readonly #capacity: number;
  readonly #clock: () => number;

  constructor(path: string, capacity = 10000, clock = Date.now) {
    if (typeof path !== "string" || !path.length || !Number.isSafeInteger(capacity) ||
        capacity < 1 || capacity > 100000 || typeof clock !== "function") {
      throw new Error("Invalid local security storage configuration.");
    }
    this.#capacity = capacity;
    this.#clock = clock;
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 50;
        PRAGMA trusted_schema = OFF;
        CREATE TABLE IF NOT EXISTS rate_counters (
          key TEXT PRIMARY KEY NOT NULL,
          count INTEGER NOT NULL CHECK (count > 0),
          expires INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS rate_counters_expiry ON rate_counters(expires);
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  async consume(buckets: readonly RateLimitBucket[]): Promise<RateLimitDecision> {
    if (!Array.isArray(buckets) || buckets.length < 1 || buckets.length > 16) throw new Error("Invalid rate-limit batch.");
    const seen = new Set<string>();
    for (const bucket of buckets) {
      if (typeof bucket.key !== "string" || !bucket.key.length || bucket.key.length > 2048 ||
          seen.has(bucket.key) || !Number.isSafeInteger(bucket.limit) || bucket.limit < 1 ||
          !Number.isSafeInteger(bucket.windowMs) || bucket.windowMs < 1 || bucket.windowMs > 3600000) {
        throw new Error("Invalid rate-limit bucket.");
      }
      seen.add(bucket.key);
    }
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const now = this.#clock();
      if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - 3600000) throw new Error("Invalid rate-limit clock.");
      this.#db.prepare("DELETE FROM rate_counters WHERE expires <= ?").run(now);
      const lookup = this.#db.prepare("SELECT count, expires FROM rate_counters WHERE key = ?");
      let missing = 0;
      let retryMs = 0;
      for (const bucket of buckets) {
        const row = lookup.get(bucket.key) as { count: number; expires: number } | undefined;
        if (!row) missing++;
        else if (row.count >= bucket.limit) retryMs = Math.max(retryMs, row.expires - now);
      }
      const total = this.#db.prepare("SELECT COUNT(*) AS total FROM rate_counters").get() as { total: number };
      const retry = retryMs > 0 ? Math.max(1, Math.ceil(retryMs / 1000)) :
        total.total + missing > this.#capacity ? 60 : 0;
      if (retry === 0) {
        const charge = this.#db.prepare(`
          INSERT INTO rate_counters(key, count, expires) VALUES (?, 1, ?)
          ON CONFLICT(key) DO UPDATE SET count = count + 1
        `);
        for (const bucket of buckets) charge.run(bucket.key, now + bucket.windowMs);
      }
      this.#db.exec("COMMIT");
      return { allowed: retry === 0, retryAfterSeconds: retry };
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
