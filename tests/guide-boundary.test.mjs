import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {McpEndpoint} from "../src/transport/McpEndpoint.ts";
import {RateLimiter} from "../src/security/RateLimiter.ts";
import {SqliteRateLimitStore} from "../src/security/SqliteRateLimitStore.ts";
import {ConcurrencyLimiter} from "../src/security/ConcurrencyLimiter.ts";

test("guides require OAuth scopes; writes require no prior guide delivery",async()=>{
 const rateStore=new SqliteRateLimitStore(":memory:");
 const guide=readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
 let writes=0,guideCalls=0,id=0;
 const endpoint=new McpEndpoint({
 limiter:new RateLimiter(rateStore),concurrency:new ConcurrencyLimiter(),
 hosts:["pmcp.example"],origins:[],metadata:()=>undefined,
 authenticate:async req=>{
  const token=req.headers.get("Authorization");
  return token==="Bearer writer"?{principal:"writer",scopes:["pmcp:write"]}:token==="Bearer reader"?{principal:"reader",scopes:["pmcp:read"]}:undefined;
 },
 handlersFor:()=>new Map([["write_guide",()=>{guideCalls++;return {markdown:guide};}],["write_knowledge",()=>{writes++;return {markdown:"written"};}]])
 });
 const call=async(name,token,args={})=>{
  const response=await endpoint.fetch(new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:"pmcp.example",Accept:"application/json, text/event-stream","Content-Type":"application/json","MCP-Protocol-Version":"2025-11-25",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name,arguments:args}})}),"peer");
  if(response.status!==200)return {status:response.status};
  const body=await response.text();
  const message=response.headers.get("content-type")?.includes("text/event-stream")?JSON.parse(body.split("\n").find(l=>l.startsWith("data: ")).slice(6)):JSON.parse(body);
  return message.result;
 };
 try{
  assert.equal((await call("write_guide")).status,401);
  assert.match((await call("write_guide","reader")).content[0].text,/FORBIDDEN/);
  assert.equal(guideCalls,0);
  assert.match((await call("write_knowledge","writer",{operation:"create"})).content[0].text,/INVALID_REQUEST/);
  assert.equal(writes,0);
  assert.equal((await call("write_knowledge","writer",{operation:"create",markdown:"# Collection: a"})).content[0].text,"written");
  assert.equal(writes,1);assert.equal(guideCalls,0);
  assert.equal((await call("write_guide","writer")).content[0].text,guide);
  assert.equal(guideCalls,1);
 }finally{rateStore.close();}
});
