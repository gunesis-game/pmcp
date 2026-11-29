import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";

const policy = { ingressPerMinute: 3, ingressGlobalPerMinute: 100, principalPerMinute: 10,
  operations: { write_knowledge: 1 } };
const request = (headers = {}, body = "{}") => new Request("https://pmcp.example/mcp", {
  method: "POST", headers: { Host: "pmcp.example", "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25", ...headers }, body
});

test("mandatory security configuration cannot be omitted", () => {
  assert.throws(() => new ToolBoundary(new Map()), /quota/);
  assert.throws(() => new McpEndpoint({}), /security configuration/);
});

test("ingress limits apply before authentication and SDK processing", async () => {
  let auth = 0;
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(), limiter: new RateLimiter(policy),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: [],
    authenticate: async () => { auth++; return undefined; },
    handlersFor: () => { throw new Error("must not execute"); } });
  for (let i = 0; i < 3; i++) assert.equal((await endpoint.fetch(request(), "peer")).status, 401);
  const denied = await endpoint.fetch(request({ "X-Forwarded-For": "spoofed" }), "peer");
  assert.equal(denied.status, 429);
  assert.equal(auth, 3);
  assert.match(await denied.text(), /^# Error: RATE_LIMITED/);
});

test("host and origin checks reject before authentication", async () => {
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(), limiter: new RateLimiter(policy),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: ["https://trusted.example"],
    authenticate: async () => { throw new Error("must not authenticate"); },
    handlersFor: () => { throw new Error("must not execute"); } });
  assert.equal((await endpoint.fetch(request({ Host: "evil.example" }), "peer")).status, 403);
  assert.equal((await endpoint.fetch(request({ Origin: "https://evil.example" }), "peer")).status, 403);
});

test("verified principal quota survives different ingress peers", async () => {
  let writes = 0;
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(), limiter: new RateLimiter(policy),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: [], authenticate: async () => ({ principal: "alice", scopes: ["pmcp:read", "pmcp:write"] }),
    handlersFor: () => new Map([["write_knowledge", () => { writes++; return { markdown: "written" }; }]]) });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "write_knowledge", arguments: { operation: "create", markdown: "# Collection: a" }
  } });
  const first = await endpoint.fetch(request({}, body), "peer1");
  assert.equal(first.status, 200);
  assert.match(await first.text(), /written/);
  const second = await endpoint.fetch(request({}, body), "peer2");
  assert.equal(second.status, 200);
  assert.match(await second.text(), /RATE_LIMITED/);
  assert.equal(writes, 1);
});

test("strict JSON preflight rejects duplicate arguments, nested input and batches before SDK dispatch",async()=>{
 let factories=0,calls=0;
 const endpoint=new McpEndpoint({concurrency:new ConcurrencyLimiter(),limiter:new RateLimiter(),
  metadata:()=>undefined,hosts:["pmcp.example"],origins:[],
  authenticate:async()=>({principal:"alice",scopes:["pmcp:write"]}),
  handlersFor:()=>{factories++;return new Map([["write_knowledge",()=>{calls++;return {markdown:"written"};}] ]);}
 });
 const prefix='{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"write_knowledge","arguments":';
 const valid=prefix+'{"operation":"create","markdown":"# Collection: a"}}}';
 for(const body of [
  prefix+'{"operation":"create","operation":"replace","markdown":"# Collection: a"}}}',
  prefix+'{"operation":"create","\\u006fperation":"replace","markdown":"# Collection: a"}}}',
  prefix+'{"extra":'+'['.repeat(70)+'0'+']'.repeat(70)+'}}}',
  '['+valid+']',
  '{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/list"}'
 ]){
  const response=await endpoint.fetch(request({},body),"peer");
  assert.equal(response.status,400);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.equal((await response.json()).id,null);
 }
 const tooLarge=await endpoint.fetch(request({},"x".repeat(262145)),"peer");
 assert.equal(tooLarge.status,413);
 assert.equal(factories,0);assert.equal(calls,0);
 const good=await endpoint.fetch(request({},valid),"peer");
 assert.equal(good.status,200);
 assert.match(await good.text(),/written/);
 assert.equal(calls,1);
});
