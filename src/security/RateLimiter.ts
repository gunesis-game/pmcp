import type { RateLimitStore } from "./RateLimitStore.ts";

export type RateLimitPolicy = Readonly<{
  ingressPerMinute: number;
  ingressGlobalPerMinute: number;
  principalPerMinute: number;
  operations: Readonly<Record<string, number>>;
}>;

/** Shared policy for every transport; only trusted identities may reach this class. */
export class RateLimiter {
  readonly #store: RateLimitStore;
  readonly #policy: RateLimitPolicy;

  constructor(store: RateLimitStore, policy: RateLimitPolicy = {
    ingressPerMinute: 120,
    ingressGlobalPerMinute: 12000,
    principalPerMinute: 120,
    operations: { search_guide: 20, write_guide: 20, search_knowledge: 60, get_knowledge: 60, write_knowledge: 15 }
  }) {
    const limits = [policy.ingressPerMinute, policy.ingressGlobalPerMinute, policy.principalPerMinute,
      ...Object.values(policy.operations)];
    if (limits.some(limit => !Number.isSafeInteger(limit) || limit < 1)) throw new Error("Invalid rate-limit policy.");
    this.#store = store;
    this.#policy = structuredClone(policy);
  }

  ingress(peer: string) {
    this.#identity(peer);
    return this.#store.consume([
      { key: "ingress:global", limit: this.#policy.ingressGlobalPerMinute, windowMs: 60000 },
      { key: JSON.stringify(["peer", peer]), limit: this.#policy.ingressPerMinute, windowMs: 60000 }
    ]);
  }

  operation(principal: string, operation: string) {
    this.#identity(principal);
    const buckets = [
      { key: JSON.stringify(["principal", principal]), limit: this.#policy.principalPerMinute, windowMs: 60000 }
    ];
    // Unknown names still consume the total quota; never allocate attacker-selected buckets.
    if (Object.hasOwn(this.#policy.operations, operation)) {
      buckets.push({ key: JSON.stringify(["operation", principal, operation]),
        limit: this.#policy.operations[operation], windowMs: 60000 });
    }
    return this.#store.consume(buckets);
  }

  #identity(value: string) {
    if (typeof value !== "string" || value.length === 0 || value.length > 256) throw new Error("Invalid trusted identity.");
  }
}
