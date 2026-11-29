import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { MemoryConcurrencyStore } from "../src/security/MemoryConcurrencyStore.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";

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
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(new MemoryConcurrencyStore()), limiter: new RateLimiter(new MemoryRateLimitStore(), policy),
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
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(new MemoryConcurrencyStore()), limiter: new RateLimiter(new MemoryRateLimitStore(), policy),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: ["https://trusted.example"],
    authenticate: async () => { throw new Error("must not authenticate"); },
    handlersFor: () => { throw new Error("must not execute"); } });
  assert.equal((await endpoint.fetch(request({ Host: "evil.example" }), "peer")).status, 403);
  assert.equal((await endpoint.fetch(request({ Origin: "https://evil.example" }), "peer")).status, 403);
});

test("verified principal quota survives different ingress peers", async () => {
  let writes = 0;
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(new MemoryConcurrencyStore()), limiter: new RateLimiter(new MemoryRateLimitStore(), policy),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: [], authenticate: async () => ({ principal: "alice", scopes: ["pmcp:read", "pmcp:write"] }),
    handlersFor: () => new Map([["write_knowledge", () => { writes++; return { markdown: "written" }; }]]) });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "write_knowledge", arguments: { operation: "create", markdown: "# Collection: a" }
  } });
  const first = await endpoint.fetch(request({}, body), "peer1");
  assert.equal(first.status, 200);
  assert.match(await first.text(), /UNAVAILABLE/);
  const second = await endpoint.fetch(request({}, body), "peer2");
  assert.equal(second.status, 200);
  assert.match(await second.text(), /RATE_LIMITED/);
  assert.equal(writes, 0);
});
