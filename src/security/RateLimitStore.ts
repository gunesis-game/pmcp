export interface RateLimitBucket {
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

/** Atomically consume all buckets or none. Implementations must bound storage. */
export interface RateLimitStore {
  consume(buckets: readonly RateLimitBucket[]): Promise<RateLimitDecision>;
}
