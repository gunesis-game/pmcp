import assert from "node:assert/strict";
import {test} from "node:test";
import {McpEndpoint} from "../src/transport/McpEndpoint.ts";
import {RateLimiter} from "../src/security/RateLimiter.ts";
import {MemoryRateLimitStore} from "../src/security/MemoryRateLimitStore.ts";
import {ConcurrencyLimiter} from "../src/security/ConcurrencyLimiter.ts";
import {MemoryConcurrencyStore} from "../src/security/MemoryConcurrencyStore.ts";
import {SqliteGuideDeliveryStore} from "../src/security/SqliteGuideDeliveryStore.ts";
import {GuideConsultation} from "../src/security/GuideConsultation.ts";

test("one stateless SDK path permits consulted writes using verified credentials",async()=>{
 const store=new SqliteGuideDeliveryStore(":memory:");
 let writes=0,id=0;
 const endpoint=new McpEndpoint({
 limiter:new RateLimiter(new MemoryRateLimitStore()),concurrency:new ConcurrencyLimiter(new MemoryConcurrencyStore()),
 hosts:["pmcp.example"],origins:[],metadata:()=>undefined,
 authenticate:async req=>({principal:"alice",credentialId:req.headers.get("X-Test-Credential")??"a",scopes:["pmcp:read","pmcp:write"]}),
 handlersFor:()=>new Map([["write_knowledge",()=>{writes++;return {markdown:"written"};}]]),
 guide:new GuideConsultation(store,"# Writing guide","1")
 });
 const call=async(credential="a")=>{
 const response=await endpoint.fetch(new Request("https://pmcp.example/mcp",{method:"POST",
 headers:{Host:"pmcp.example",Accept:"application/json, text/event-stream","Content-Type":"application/json","MCP-Protocol-Version":"2025-11-25","X-Test-Credential":credential},
 body:JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name:"write_knowledge",arguments:{operation:"create",markdown:"# Collection: a"}}})}),"peer");
 assert.equal(response.status,200);
 assert.equal(response.headers.get("Mcp-Session-Id"),null);
 return response.text();
 };
 try{
 assert.match(await call(),/GUIDE_REQUIRED/);
 assert.equal(writes,0);
 assert.match(await call(),/written/);
 assert.equal(writes,1);
 assert.match(await call("b"),/GUIDE_REQUIRED/);
 assert.equal(writes,1);
 }finally{store.close();}
});
