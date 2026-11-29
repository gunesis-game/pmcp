import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteTelemetryStore } from "../src/security/SqliteTelemetryStore.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { MemoryConcurrencyStore } from "../src/security/MemoryConcurrencyStore.ts";

test("telemetry retains newest bounded events and never persists arbitrary input", async () => {
  const dir = mkdtempSync(join(tmpdir(),"pmcp-telemetry-"));
  const path = join(dir,"telemetry.sqlite");
  const logs = new SqliteTelemetryStore(path,3);
  const db = new DatabaseSync(path);
  try {
    logs.record("host_denied");
    logs.record("authentication_denied");
    logs.record("request_invalid","secret-token-in-name");
    logs.record("permission_denied","write_knowledge");
    logs.record("secret-event");
    const rows = db.prepare("SELECT * FROM security_events ORDER BY id").all();
    assert.deepEqual(rows.map(r=>r.event),["authentication_denied","request_invalid","permission_denied"]);
    assert.equal(rows[1].operation,"unknown");
    assert.ok(rows.every(r=>Number.isSafeInteger(r.timestamp_ms)));
    assert.doesNotMatch(JSON.stringify(rows),/secret/);
    assert.equal(logs.droppedEvents,1);
    db.exec("BEGIN IMMEDIATE");
    logs.record("ingress_limited");
    db.exec("ROLLBACK");
    assert.equal(logs.droppedEvents,2);
  } finally {db.close();logs.close();rmSync(dir,{recursive:true,force:true});}
  logs.record("host_denied");
  assert.equal(logs.droppedEvents,3);
});

test("MCP ingress and tool denials record only fixed event categories", async () => {
  const dir = mkdtempSync(join(tmpdir(),"pmcp-telemetry-"));
  const path = join(dir,"telemetry.sqlite");
  const logs = new SqliteTelemetryStore(path);
  const db = new DatabaseSync(path);
  const limiter = new RateLimiter(new MemoryRateLimitStore(),{ingressPerMinute:2,ingressGlobalPerMinute:100,principalPerMinute:10,operations:{write_knowledge:5}});
  try {
    const endpoint = new McpEndpoint({limiter,telemetry:logs,concurrency:new ConcurrencyLimiter(new MemoryConcurrencyStore()),
      hosts:["pmcp.example"],origins:[],metadata:()=>undefined,authenticate:async()=>undefined,handlersFor:()=>new Map()});
    const request = host=>new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:host,Authorization:"Bearer secret-token"},body:"{}"});
    assert.equal((await endpoint.fetch(request("evil.example"),"private-peer")).status,403);
    assert.equal((await endpoint.fetch(request("pmcp.example"),"private-peer")).status,401);
    assert.equal((await endpoint.fetch(request("pmcp.example"),"private-peer")).status,429);
    const boundary = new ToolBoundary(new Map(),{limiter,principal:"private-person",scopes:["pmcp:read"]},undefined,logs);
    assert.match((await boundary.callTool("write_knowledge",{operation:"create",markdown:"private-markdown"})).content[0].text,/FORBIDDEN/);
    const rows = db.prepare("SELECT * FROM security_events ORDER BY id").all();
    assert.deepEqual(rows.map(r=>r.event),["host_denied","authentication_denied","ingress_limited","permission_denied"]);
    assert.doesNotMatch(JSON.stringify(rows),/private-|secret-token|evil.example/);
  } finally {db.close();logs.close();rmSync(dir,{recursive:true,force:true});}
});
