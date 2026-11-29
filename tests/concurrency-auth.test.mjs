import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryConcurrencyStore } from "../src/security/MemoryConcurrencyStore.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";

test("concurrency admission is atomic and release is idempotent", async () => {
  const limiter = new ConcurrencyLimiter(new MemoryConcurrencyStore(), { global: 2, principal: 1, ingress: 2 });
  const first = await limiter.principal("alice");
  assert.equal(await limiter.principal("alice"), undefined);
  const second = await limiter.principal("bob");
  assert.equal(await limiter.principal("charlie"), undefined);
  await first();
  await first();
  const third = await limiter.principal("charlie");
  assert.ok(third);
  assert.equal(await limiter.principal("alice"), undefined);
  await second();
  await third();
});

test("parallel admission cannot overspend and active slots cannot be evicted", async () => {
  const store = new MemoryConcurrencyStore(2);
  const scope = [{ key: "global", limit: 1 }, { key: "alice", limit: 1 }];
  const slots = await Promise.all(Array.from({ length: 20 }, () => store.acquire(scope)));
  assert.equal(slots.filter(Boolean).length, 1);
  assert.equal(await store.acquire([{ key: "other", limit: 1 }]), undefined);
  await slots.find(Boolean)();
  assert.ok(await store.acquire([{ key: "other", limit: 1 }]));
});

test("MCP endpoint holds principal slot until work settles and rejects parallel calls", async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  let finish;
  const work = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const endpoint = new McpEndpoint({
    limiter: new RateLimiter(new MemoryRateLimitStore()),
    concurrency: new ConcurrencyLimiter(new MemoryConcurrencyStore(), { global: 2, principal: 1, ingress: 4 }),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: [],
    authenticate: async () => ({ principal: "alice", scopes: ["pmcp:read", "pmcp:write"] }),
    handlersFor: () => new Map([["get_knowledge", async () => {
      calls++;
      started();
      await work;
      return { markdown: "done" };
    }]])
  });
  const request = () => new Request("https://pmcp.example/mcp", { method: "POST", headers: {
    Host: "pmcp.example", "Content-Type": "application/json", Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-11-25"
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "get_knowledge", arguments: { references: ["a"] }
  } }) });
  const first = endpoint.fetch(request(), "peer-a");
  try {
    await ready;
    const denied = await endpoint.fetch(request(), "peer-b");
    assert.equal(denied.status, 429);
    assert.equal(calls, 1);
  } finally {
    finish();
    assert.equal((await first).status, 200);
  }
  assert.equal((await endpoint.fetch(request(), "peer-c")).status, 200);
  assert.equal(calls, 2);
});
