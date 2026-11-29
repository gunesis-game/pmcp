import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ExecutionDeadline } from "../src/security/ExecutionDeadline.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { MemoryConcurrencyStore } from "../src/security/MemoryConcurrencyStore.ts";

test("cooperative deadline waits for actual settlement, including ignored cancellation", async () => {
  let finish, cancelled;
  const started = new Promise(resolve => { cancelled = resolve; });
  const pending = new Promise(resolve => { finish = resolve; });
  let settled = false;
  const work = new ExecutionDeadline(10).run(async signal => {
    signal.addEventListener("abort", cancelled, {once:true});
    await pending;
    return "late";
  }).finally(()=>{ settled = true; });
  const rejected = assert.rejects(work,{name:"TimeoutError"});
  await started;
  assert.equal(settled,false);
  finish();
  await rejected;
  assert.equal(settled,true);
});

test("pre-cancelled requests never start work; handler errors are sanitized", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(new ExecutionDeadline().run(()=>{throw new Error("must not run");},controller.signal),{name:"AbortError"});
  const boundary = new ToolBoundary(new Map([["get_knowledge",()=>{throw new Error("private failure");}]]),
    {limiter:new RateLimiter(new MemoryRateLimitStore()),principal:"alice",scopes:["pmcp:read"]});
  const result = await boundary.callTool("get_knowledge",{references:["a"]});
  assert.match(result.content[0].text,/UNAVAILABLE/);
  assert.doesNotMatch(result.content[0].text,/private failure/);
});

test("MCP retains concurrency slot until timed-out handler settles", async () => {
  let finish, started;
  const aborted = new Promise(resolve=>{started=resolve;});
  const pending = new Promise(resolve=>{finish=resolve;});
  const endpoint = new McpEndpoint({
    limiter:new RateLimiter(new MemoryRateLimitStore()),
    concurrency:new ConcurrencyLimiter(new MemoryConcurrencyStore(),{global:2,principal:1,ingress:4}),
    executionDeadlineMs:10, hosts:["pmcp.example"],origins:[],metadata:()=>undefined,
    authenticate:async()=>({principal:"alice",scopes:["pmcp:read"]}),
    handlersFor:()=>new Map([["get_knowledge",async (args,signal)=>{
      signal.addEventListener("abort",started,{once:true});
      await pending;
      return {markdown:"late private result"};
    }]])
  });
  const request=()=>new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:"pmcp.example",
    "Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"get_knowledge",arguments:{references:["a"]}}})});
  const first=endpoint.fetch(request(),"peer");
  try {
    await aborted;
    assert.equal((await endpoint.fetch(request(),"peer")).status,429);
  } finally {finish();}
  const text=await (await first).text();
  assert.match(text,/Execution deadline exceeded/);
  assert.doesNotMatch(text,/late private result/);
});
