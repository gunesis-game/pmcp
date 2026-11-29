import assert from "node:assert/strict";
import { test } from "node:test";
import { RedisRateLimitStore } from "../src/security/RedisRateLimitStore.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { IngressGate } from "../src/security/IngressGate.ts";

test("shared rate store sends all scopes in one atomic invocation with a cluster-safe namespace", async () => {
  let calls = 0;
  const store = new RedisRateLimitStore(async (script, keys, args) => {
    calls++;
    assert.match(script, /redis.call\('TIME'\)/);
    assert.match(script, /HINCRBY/);
    assert.deepEqual(keys, ["pmcp:{test}:counts", "pmcp:{test}:expiry"]);
    assert.deepEqual(args, ["100", "2", "global", "10", "60000", "peer", "2", "60000"]);
    return calls === 1 ? [1, 0] : [0, 15];
  }, "test", 100);
  const buckets = [{key:"global",limit:10,windowMs:60000},{key:"peer",limit:2,windowMs:60000}];
  assert.deepEqual(await store.consume(buckets), {allowed:true,retryAfterSeconds:0});
  assert.deepEqual(await store.consume(buckets), {allowed:false,retryAfterSeconds:15});
  assert.equal(calls, 2);
  await assert.rejects(store.consume([buckets[0],buckets[0]]), /bucket/);
  assert.equal(calls, 2);
});

test("shared rate storage failure or malformed result fails ingress closed", async () => {
  for (const execute of [async () => { throw new Error("private backend detail"); }, async () => [1, 12], async () => ["1",0]]) {
    const gate = new IngressGate(new RateLimiter(new RedisRateLimitStore(execute,"test")));
    const result = await gate.check("peer");
    assert.equal(result.status,503);
    assert.doesNotMatch(await result.text(), /private backend detail/);
  }
});
