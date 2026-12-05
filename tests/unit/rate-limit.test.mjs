import assert from "node:assert/strict";
import { test } from "node:test";
import { RateLimiter } from "../../src/security/RateLimiter.ts";
import { McpEndpoint } from "../../src/transport/McpEndpoint.ts";
import { ConcurrencyLimiter } from "../../src/security/ConcurrencyLimiter.ts";
const ingress=limiter=>{const endpoint=new McpEndpoint({limiter,concurrency:new ConcurrencyLimiter(),hosts:["pmcp.example"],origins:[],metadata:()=>undefined,authenticate:async()=>undefined,handlersFor:()=>new Map()});return {check:async peer=>{const r=await endpoint.fetch(new Request("https://pmcp.example/mcp",{headers:{Host:"pmcp.example"}}),peer);return r.status===401?undefined:r;}};};
import { ToolBoundary } from "../../src/tools/ToolBoundary.ts";

const policy = { ingressPerMinute: 2, ingressGlobalPerMinute: 3, principalPerMinute: 3,
  operations: { write_knowledge: 1, get_knowledge: 3 } };

test("rate limits isolate principals, enforce operation and total quotas, and expire", async () => {
  let now = 0;
  const limiter = new RateLimiter(policy,100,()=>now);
  assert.equal((await limiter.operation("alice", "write_knowledge")).allowed, true);
  assert.equal((await limiter.operation("alice", "write_knowledge")).allowed, false);
  assert.equal((await limiter.operation("bob", "write_knowledge")).allowed, true);
  for (let i = 0; i < 2; i++) assert.equal((await limiter.operation("alice", "get_knowledge")).allowed, true);
  assert.equal((await limiter.operation("alice", "unknown")).allowed, false);
  now = 59500;
  assert.equal((await limiter.operation("alice", "get_knowledge")).retryAfterSeconds, 1);
  now = 60000;
  assert.equal((await limiter.operation("alice", "write_knowledge")).allowed, true);
});

test("ingress limits run across peers and return Markdown 429 with Retry-After", async () => {
  const gate = ingress(new RateLimiter(policy));
  assert.equal(await gate.check("peer-a"), undefined);
  assert.equal(await gate.check("peer-a"), undefined);
  const rejection = await gate.check("peer-a");
  assert.equal(rejection.status, 429);
  assert.ok(Number(rejection.headers.get("Retry-After")) > 0);
  assert.match(await rejection.text(), /^# Error: RATE_LIMITED/);
  assert.equal(await gate.check("peer-b"), undefined);
  assert.equal((await gate.check("peer-c")).status, 429);
});

test("bounded counter storage never evicts active quotas", async () => {
  let now = 0;
  const limiter=new RateLimiter(policy,2,()=>now);
  assert.equal((await limiter.operation("a","write_knowledge")).allowed,true);
  assert.equal((await limiter.operation("b","write_knowledge")).allowed,false);
  assert.equal((await limiter.operation("a","write_knowledge")).allowed,false);
  now=60000;
  assert.equal((await limiter.operation("b","write_knowledge")).allowed,true);
});

test("parallel calls cannot overspend process-local quota", async () => {
  const limiter = new RateLimiter(policy);
  const results = await Promise.all(Array.from({ length: 20 }, () => limiter.operation("alice", "write_knowledge")));
  assert.equal(results.filter(result => result.allowed).length, 1);
});

test("tool quota is charged before validation and handler dispatch across request instances", async () => {
  const limiter = new RateLimiter(policy);
  let calls = 0;
  const boundary = () => new ToolBoundary(new Map([["write_knowledge", () => {
    calls++;
    return { markdown: "written" };
  }]]), { limiter, principal: "alice", scopes: ["pmcp:read", "pmcp:write"] });
  const invalid = await boundary().callTool("write_knowledge", { operation: "create" });
  assert.match(invalid.content[0].text, /^# Error: INVALID_REQUEST/);
  const rejected = await boundary().callTool("write_knowledge", { operation: "create", markdown: "# Collection: a" });
  assert.match(rejected.content[0].text, /^# Error: RATE_LIMITED/);
  assert.equal(rejected.isError, true);
  assert.equal(calls, 0);
});

test("counter failure denies ingress and tool execution", async () => {
  const limiter = new RateLimiter(policy,100,()=>{throw new Error("private backend detail");});
  const gate = ingress(limiter);
  assert.equal((await gate.check("peer")).status, 503);
  const boundary = new ToolBoundary(new Map([["get_knowledge", () => { throw new Error("must not run"); }]]),
    { limiter, principal: "alice", scopes: ["pmcp:read", "pmcp:write"] });
  const result = await boundary.callTool("get_knowledge", { references: ["a"] });
  assert.match(result.content[0].text, /^# Error: UNAVAILABLE/);
  assert.doesNotMatch(result.content[0].text, /private backend/);
});

// --- Rate limiter lifecycle (merged from rate-limit-lifecycle.test.mjs) ---
const lifecyclePolicy={ingressPerMinute:1,ingressGlobalPerMinute:2,principalPerMinute:2,operations:{write_knowledge:1}};
test("denied bucket does not charge other buckets; restart resets temporary counters",async()=>{
 let now=0;
 const limiter=new RateLimiter(lifecyclePolicy,100,()=>now);
 assert.equal((await limiter.ingress("a")).allowed,true);
 assert.equal((await limiter.ingress("a")).allowed,false);
 assert.equal((await limiter.ingress("b")).allowed,true);
 assert.equal((await limiter.ingress("c")).allowed,false);
 assert.equal((await new RateLimiter(lifecyclePolicy).ingress("c")).allowed,true);
 now=60000;
 assert.equal((await limiter.ingress("c")).allowed,true);
 now=0;
 await assert.rejects(limiter.ingress("c"),/clock/);
});
