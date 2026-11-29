import assert from "node:assert/strict";
import {test} from "node:test";
import {RateLimiter} from "../src/security/RateLimiter.ts";
const policy={ingressPerMinute:1,ingressGlobalPerMinute:2,principalPerMinute:2,operations:{write_knowledge:1}};
test("denied bucket does not charge other buckets; restart resets temporary counters",async()=>{
 let now=0;
 const limiter=new RateLimiter(policy,100,()=>now);
 assert.equal((await limiter.ingress("a")).allowed,true);
 assert.equal((await limiter.ingress("a")).allowed,false);
 assert.equal((await limiter.ingress("b")).allowed,true);
 assert.equal((await limiter.ingress("c")).allowed,false);
 assert.equal((await new RateLimiter(policy).ingress("c")).allowed,true);
 now=60000;
 assert.equal((await limiter.ingress("c")).allowed,true);
 now=0;
 await assert.rejects(limiter.ingress("c"),/clock/);
});
