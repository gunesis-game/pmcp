type Counter={count:number;expires:number};
type Bucket={key:string;limit:number;windowMs:number};

export type RateLimitPolicy = Readonly<{
  ingressPerMinute: number;
  ingressGlobalPerMinute: number;
  principalPerMinute: number;
  operations: Readonly<Record<string, number>>;
}>;

/** Shared policy for every transport; only trusted identities may reach this class. */
export class RateLimiter {
  readonly #counters=new Map<string,Counter>();
  readonly #capacity:number;
  readonly #clock:()=>number;
  #last=0;
  readonly #policy: RateLimitPolicy;

  constructor(policy: RateLimitPolicy = {
    ingressPerMinute: 120,
    ingressGlobalPerMinute: 12000,
    principalPerMinute: 120,
    operations: { search_guide: 20, write_guide: 20, search_knowledge: 60, get_knowledge: 60, write_knowledge: 15 }
  }, capacity=10000, clock=()=>performance.now()) {
    const limits = [policy.ingressPerMinute, policy.ingressGlobalPerMinute, policy.principalPerMinute,
      ...Object.values(policy.operations)];
    if (limits.some(limit => !Number.isSafeInteger(limit) || limit < 1)) throw new Error("Invalid rate-limit policy.");
    if(!Number.isSafeInteger(capacity)||capacity<2||capacity>100000||typeof clock!=="function")throw new Error("Invalid rate-limit configuration.");
    this.#capacity=capacity;this.#clock=clock;
    this.#policy = structuredClone(policy);
  }

  ingress(peer: string) {
    this.#identity(peer);
    return this.#consume([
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
    return this.#consume(buckets);
  }

  async #consume(buckets:readonly Bucket[]){
    const now=this.#clock();
    if(!Number.isFinite(now)||now<this.#last||now>Number.MAX_SAFE_INTEGER-60000)throw new Error("Invalid rate-limit clock.");
    this.#last=now;
    let retry=0,missing=0;
    for(const bucket of buckets){
      const counter=this.#counters.get(bucket.key);
      if(!counter||counter.expires<=now){
        this.#counters.delete(bucket.key);missing++;
      }else if(counter.count>=bucket.limit)retry=Math.max(retry,Math.ceil((counter.expires-now)/1000));
    }
    if(retry)return {allowed:false,retryAfterSeconds:retry};
    if(this.#counters.size+missing>this.#capacity){
      for(const [key,counter] of this.#counters)if(counter.expires<=now)this.#counters.delete(key);
      if(this.#counters.size+missing>this.#capacity)return {allowed:false,retryAfterSeconds:60};
    }
    for(const bucket of buckets){
      const counter=this.#counters.get(bucket.key);
      if(counter)counter.count++;
      else this.#counters.set(bucket.key,{count:1,expires:now+bucket.windowMs});
    }
    return {allowed:true,retryAfterSeconds:0};
  }

  #identity(value: string) {
    if (typeof value !== "string" || value.length === 0 || value.length > 256) throw new Error("Invalid trusted identity.");
  }
}
