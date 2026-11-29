import assert from "node:assert/strict";
import { test } from "node:test";
import { SecurityLog } from "../src/security/SecurityLog.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";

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
