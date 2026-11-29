import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { SqliteGuideDeliveryStore } from "../src/security/SqliteGuideDeliveryStore.ts";
import { GuideConsultation } from "../src/security/GuideConsultation.ts";
import { SqliteRateLimitStore } from "../src/security/SqliteRateLimitStore.ts";

const guide = readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
const http = {transport:"http",principal:"alice",credentialId:"agent-a"};
const mcp = {...http,transport:"mcp",sessionId:"session-a"};

test("first write delivers complete guide without permitting mutation; later write is admitted", async () => {
  const store = new SqliteGuideDeliveryStore(":memory:");
  try {
    const policy = new GuideConsultation(store,guide,"1.1");
    const denied = await policy.beforeWrite(http);
    assert.equal(denied.isError,true);
    assert.match(denied.markdown,/^# Error: GUIDE_REQUIRED/);
    assert.ok(denied.markdown.endsWith(guide));
    assert.equal(await policy.beforeWrite(http),undefined);
    assert.equal((await policy.deliver(mcp)).markdown,guide);
    assert.equal(await policy.beforeWrite(mcp),undefined);
    for (const scope of [{...mcp,sessionId:"session-b"},{...http,principal:"bob"},{...http,credentialId:"agent-b"}]) {
      assert.match((await policy.beforeWrite(scope)).markdown,/GUIDE_REQUIRED/);
    }
    assert.match((await new GuideConsultation(store,guide,"1.2").beforeWrite(http)).markdown,/GUIDE_REQUIRED/);
    await store.invalidateSession(mcp);
    assert.match((await policy.beforeWrite(mcp)).markdown,/GUIDE_REQUIRED/);
    await store.invalidateCredential("alice","agent-a");
    assert.equal(await store.has(http,"1.1"),false);
    assert.equal(await store.has(mcp,"1.1"),false);
  } finally { store.close(); }
});

test("proof expires without sliding on writes and coexists with rate limits in one file", async () => {
  const dir = mkdtempSync(join(tmpdir(),"pmcp-guide-"));
  const path = join(dir,"security.sqlite");
  let now = 1000;
  let store = new SqliteGuideDeliveryStore(path,10,()=>now);
  const rates = new SqliteRateLimitStore(path,10,()=>now);
  try {
    await store.record(http,"1.1");
    assert.equal((await rates.consume([{key:"peer",limit:1,windowMs:60000}])).allowed,true);
    store.close();
    store = new SqliteGuideDeliveryStore(path,10,()=>now);
    now += 86399999;
    assert.equal(await store.has(http,"1.1"),true);
    now++;
    assert.equal(await store.has(http,"1.1"),false);
  } finally { store.close(); rates.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("missing trusted session, storage loss, capacity and failure never grant proof", async () => {
  const store = new SqliteGuideDeliveryStore(":memory:",1);
  const policy = new GuideConsultation(store,guide,"1.1");
  try {
    assert.match((await policy.beforeWrite({...mcp,sessionId:undefined})).markdown,/UNAVAILABLE/);
    assert.equal(await store.has(http,"1.1"),false);
    await policy.deliver(http);
    assert.match((await policy.beforeWrite(mcp)).markdown,/UNAVAILABLE/);
    assert.equal(await store.has(mcp,"1.1"),false);
  } finally { store.close(); }
  assert.match((await policy.beforeWrite(http)).markdown,/UNAVAILABLE/);
  const fresh = new SqliteGuideDeliveryStore(":memory:");
  try { assert.match((await new GuideConsultation(fresh,guide,"1.1").beforeWrite(http)).markdown,/GUIDE_REQUIRED/); }
  finally { fresh.close(); }
});
