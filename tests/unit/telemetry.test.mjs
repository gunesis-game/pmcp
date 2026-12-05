import { KnowledgeTools } from "../../src/tools/KnowledgeTools.ts";
import { DatabaseConsumptionBudget } from "../../src/storage/DatabaseConsumptionBudget.ts";
import { KnowledgeFailure } from "../../src/knowledge/KnowledgeFailure.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SecurityLog } from "../../src/security/SecurityLog.ts";
import { ToolBoundary } from "../../src/tools/ToolBoundary.ts";
import { McpEndpoint } from "../../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../../src/security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../../src/security/ConcurrencyLimiter.ts";

test("diagnostics are bounded, sanitized and best effort",()=>{
 const rows=[];
 const logs=new SecurityLog(line=>rows.push(JSON.parse(line)));
 logs.record("request_invalid","secret-token");
 logs.record("secret-event");
 for(let i=0;i<100;i++)logs.record("host_denied");
 assert.equal(rows.length,60);
 assert.equal(rows[0].operation,"unknown");
 assert.doesNotMatch(JSON.stringify(rows),/secret/);
 assert.doesNotThrow(()=>new SecurityLog(()=>{throw new Error("sink");}).record("host_denied"));
});

test("MCP ingress and tool denials record only fixed event categories", async () => {
  const rows=[];
  const logs=new SecurityLog(line=>rows.push(JSON.parse(line)));
  const limiter = new RateLimiter({ingressPerMinute:2,ingressGlobalPerMinute:100,principalPerMinute:10,operations:{write_knowledge:5}});
  try {
    const endpoint = new McpEndpoint({limiter,telemetry:logs,concurrency:new ConcurrencyLimiter(),
      hosts:["pmcp.example"],origins:[],metadata:()=>undefined,authenticate:async()=>undefined,handlersFor:()=>new Map()});
    const request = host=>new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:host,Authorization:"Bearer secret-token"},body:"{}"});
    assert.equal((await endpoint.fetch(request("evil.example"),"private-peer")).status,403);
    assert.equal((await endpoint.fetch(request("pmcp.example"),"private-peer")).status,401);
    assert.equal((await endpoint.fetch(request("pmcp.example"),"private-peer")).status,429);
    const boundary = new ToolBoundary(new Map(),{limiter,principal:"private-person",scopes:["pmcp:read"]},logs);
    assert.match((await boundary.callTool("write_knowledge",{operation:"create",markdown:"private-markdown"})).content[0].text,/FORBIDDEN/);
    assert.deepEqual(rows.map(r=>r.event),["host_denied","authentication_denied","ingress_limited","permission_denied"]);
    assert.doesNotMatch(JSON.stringify(rows),/private-|secret-token|evil.example/);
  } finally {}
});

test("typed knowledge failures record fixed categories without leaking failure details",async()=>{
 const rows=[];
 const logs=new SecurityLog(line=>rows.push(JSON.parse(line)));
 const identity={principal:"private-principal",scopes:["pmcp:read"]};
 const budget=new DatabaseConsumptionBudget({transactions:1,statements:10,returnedRows:10,affectedRows:10,bytes:1024});
 const database={async transaction(){throw new KnowledgeFailure("UNAVAILABLE","private provider detail");}};
 const boundary=new ToolBoundary(new KnowledgeTools(database,budget).handlersFor(identity),{...identity,limiter:new RateLimiter()},logs);
 for(let i=0;i<2;i++){
  const result=await boundary.callTool("get_knowledge",{references:["private-collection"]});
  assert.equal(result.isError,true);
  assert.deepEqual(Object.keys(result).sort(),["content","isError"]);
 }
 assert.deepEqual(rows.map(r=>[r.event,r.operation]),[["handler_unavailable","get_knowledge"],["resource_limited","get_knowledge"]]);
 assert.doesNotMatch(JSON.stringify(rows),/private/);
});
test("transport preflight and response cap log bounded fixed categories",async()=>{
 const rows=[];
 const logs=new SecurityLog(line=>rows.push(JSON.parse(line)));
 const identity={principal:"private-principal",scopes:["pmcp:read"]};
 const endpoint=new McpEndpoint({limiter:new RateLimiter(),telemetry:logs,concurrency:new ConcurrencyLimiter(),
  hosts:["pmcp.example"],origins:[],metadata:()=>undefined,authenticate:async()=>identity,handlersFor:()=>new Map()});
 const request=body=>new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:"pmcp.example","Content-Type":"application/json",Accept:"application/json, text/event-stream"},body});
 assert.equal((await endpoint.fetch(request('{"id":"private","id":"duplicate"}'),"private-peer")).status,400);
 assert.equal((await endpoint.fetch(request("x".repeat(262145)),"private-peer")).status,413);
 const boundary=new ToolBoundary(new Map([["get_knowledge",()=>({markdown:"private".repeat(10000)})]]),{...identity,limiter:new RateLimiter()},logs);
 assert.equal((await boundary.callTool("get_knowledge",{references:["private-collection"]})).isError,true);
 assert.deepEqual(rows.map(r=>r.event),["request_invalid","resource_limited","response_limited"]);
 assert.doesNotMatch(JSON.stringify(rows),/private|duplicate/);
});
