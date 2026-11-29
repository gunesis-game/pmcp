import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { MemoryConcurrencyStore } from "../src/security/MemoryConcurrencyStore.ts";
import { SqliteGuideDeliveryStore } from "../src/security/SqliteGuideDeliveryStore.ts";
import { GuideConsultation } from "../src/security/GuideConsultation.ts";

test("SDK sessions bind consultation to authenticated credential and terminate proof", async () => {
  const store = new SqliteGuideDeliveryStore(":memory:");
  const guide = readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
  const policy = new GuideConsultation(store,guide,"1.1");
  let now=1000, writes=0, id=0;
  const endpoint = new McpEndpoint({
    limiter:new RateLimiter(new MemoryRateLimitStore()), concurrency:new ConcurrencyLimiter(new MemoryConcurrencyStore()),
    hosts:["pmcp.example"],origins:[],metadata:()=>undefined,
    authenticate:async req=>({principal:req.headers.get("X-Test-Principal")??"alice",credentialId:req.headers.get("X-Test-Credential")??"a",
      scopes:["pmcp:write","pmcp:read"]}),
    handlersFor:()=>new Map([["write_knowledge",()=>{writes++;return {markdown:"written"};}]]),
    sessions:{policy,store,capacity:2,ttlMs:1000,clock:()=>now}
  });
  const call = (method,params={},session,extra={},verb="POST") => endpoint.fetch(new Request("https://pmcp.example/mcp",{
    method:verb,headers:{Host:"pmcp.example",Accept:"application/json, text/event-stream","Content-Type":"application/json",
      "MCP-Protocol-Version":"2025-11-25",...(session?{"Mcp-Session-Id":session}:{}),...extra},
    ...(verb==="POST"?{body:JSON.stringify({jsonrpc:"2.0",id:++id,method,params})}:{})
  }),"peer");
  const initialize=()=>call("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"test",version:"1"}});
  const write=session=>call("tools/call",{name:"write_knowledge",arguments:{operation:"create",markdown:"# Collection: a"}},session);
  try {
    assert.equal((await write("invented")).status,404);
    const init=await initialize();
    assert.equal(init.status,200);
    const session=init.headers.get("Mcp-Session-Id");
    assert.ok(session);
    assert.match(await (await write(session)).text(),/GUIDE_REQUIRED/);
    assert.equal(writes,0);
    assert.match(await (await write(session)).text(),/written/);
    assert.equal(writes,1);
    assert.equal((await call("tools/list",{},session,{"X-Test-Credential":"b"})).status,404);
    assert.equal((await call("tools/list",{},session,{"X-Test-Principal":"bob"})).status,404);
    const second=await initialize();
    assert.equal(second.status,200);
    assert.equal((await initialize()).status,429);
    assert.equal((await call("",{},session,{},"DELETE")).status,200);
    assert.equal(await store.has({transport:"mcp",principal:"alice",credentialId:"a",sessionId:session},"1.1"),false);
    assert.equal((await write(session)).status,404);
    now+=1000;
    assert.equal((await write(second.headers.get("Mcp-Session-Id"))).status,404);
    assert.equal((await initialize()).status,200);
  } finally {store.close();}
});
