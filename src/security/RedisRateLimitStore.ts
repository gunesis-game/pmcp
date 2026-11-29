import type { RateLimitBucket, RateLimitDecision, RateLimitStore } from "./RateLimitStore.ts";

type Execute = (script: string, keys: readonly string[], args: readonly string[]) => Promise<unknown>;

// One hash and one expiry index in the same Redis Cluster slot. Atomic script uses
// server time, bounded storage and no eviction of active counters.
const consume = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local capacity = tonumber(ARGV[1])
local n = tonumber(ARGV[2])
local expired = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now)
for _, key in ipairs(expired) do
  redis.call('HDEL', KEYS[1], key)
  redis.call('ZREM', KEYS[2], key)
end
local missing = 0
local retry = 0
for i = 1, n do
  local offset = 3 + (i - 1) * 3
  local key = ARGV[offset]
  local limit = tonumber(ARGV[offset + 1])
  local count = redis.call('HGET', KEYS[1], key)
  local expires = redis.call('ZSCORE', KEYS[2], key)
  if (count and not expires) or (expires and not count) then
    return redis.error_reply('Inconsistent rate-limit storage')
  end
  if not count then
    missing = missing + 1
  elseif tonumber(count) >= limit then
    retry = math.max(retry, tonumber(expires) - now)
  end
end
if retry > 0 then return {0, math.max(1, math.ceil(retry / 1000))} end
if redis.call('HLEN', KEYS[1]) + missing > capacity then return {0, 60} end
for i = 1, n do
  local offset = 3 + (i - 1) * 3
  local key = ARGV[offset]
  local window = tonumber(ARGV[offset + 2])
  if redis.call('HINCRBY', KEYS[1], key, 1) == 1 then
    redis.call('ZADD', KEYS[2], now + window, key)
  end
end
return {1, 0}
`;

/** Redis-compatible atomic storage; the deployment supplies an existing EVAL client.
 * Use a dedicated namespace, consistent policy/capacity across replicas and noeviction.
 * No network protocol or provider-specific client is implemented in PMCP.
 */
export class RedisRateLimitStore implements RateLimitStore {
  readonly #execute: Execute;
  readonly #keys: readonly string[];
  readonly #capacity: number;

  constructor(execute: Execute, namespace: string, capacity = 100000) {
    if (typeof execute !== "function" || !/^[a-zA-Z0-9_-]{1,64}$/.test(namespace) ||
        !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100000) {
      throw new Error("Invalid shared rate-limit configuration.");
    }
    this.#execute = execute;
    this.#keys = ["pmcp:{" + namespace + "}:counts", "pmcp:{" + namespace + "}:expiry"];
    this.#capacity = capacity;
  }

  async consume(buckets: readonly RateLimitBucket[]): Promise<RateLimitDecision> {
    if (!Array.isArray(buckets) || buckets.length < 1 || buckets.length > 16) throw new Error("Invalid rate-limit batch.");
    const args = [String(this.#capacity), String(buckets.length)];
    const seen = new Set<string>();
    for (const bucket of buckets) {
      if (typeof bucket.key !== "string" || !bucket.key.length || bucket.key.length > 2048 ||
          seen.has(bucket.key) || !Number.isSafeInteger(bucket.limit) || bucket.limit < 1 ||
          !Number.isSafeInteger(bucket.windowMs) || bucket.windowMs < 1 || bucket.windowMs > 3600000) {
        throw new Error("Invalid rate-limit bucket.");
      }
      seen.add(bucket.key);
      args.push(bucket.key, String(bucket.limit), String(bucket.windowMs));
    }
    const result = await this.#execute(consume, [...this.#keys], args);
    if (!Array.isArray(result) || result.length !== 2 ||
        !Number.isSafeInteger(result[1]) ||
        !((result[0] === 1 && result[1] === 0) || (result[0] === 0 && result[1] > 0))) {
      throw new Error("Invalid shared rate-limit result.");
    }
    return { allowed: result[0] === 1, retryAfterSeconds: result[1] };
  }
}
