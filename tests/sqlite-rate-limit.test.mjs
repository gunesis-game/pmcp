import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteRateLimitStore } from "../src/security/SqliteRateLimitStore.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { IngressGate } from "../src/security/IngressGate.ts";

const bucket = (key, limit = 2, windowMs = 1000) => ({key,limit,windowMs});

test("local SQLite counters survive reopening and are shared across file connections", async () => {
  const dir = mkdtempSync(join(tmpdir(),"pmcp-security-"));
  const path = join(dir,"security.sqlite");
  let now = 1000;
  const first = new SqliteRateLimitStore(path, 10, () => now);
  const second = new SqliteRateLimitStore(path, 10, () => now);
  try {
    assert.equal((await first.consume([bucket("global")])).allowed,true);
    assert.equal((await second.consume([bucket("global")])).allowed,true);
    assert.deepEqual(await second.consume([bucket("global")]),{allowed:false,retryAfterSeconds:1});
  } finally {
    first.close();
    second.close();
  }
  const reopened = new SqliteRateLimitStore(path, 10, () => now);
  try {
    assert.equal((await reopened.consume([bucket("global")])).allowed,false);
    now += 1000;
    assert.equal((await reopened.consume([bucket("global")])).allowed,true);
  } finally {
    reopened.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("atomic quotas, capacity, expiration and duplicate rejection", async () => {
  let now = 1000;
  const store = new SqliteRateLimitStore(":memory:",2,()=>now);
  try {
    assert.equal((await store.consume([bucket("peer",1)])).allowed,true);
    assert.equal((await store.consume([bucket("global",1),bucket("peer",1)])).allowed,false);
    assert.equal((await store.consume([bucket("global",1)])).allowed,true);
    assert.equal((await store.consume([bucket("new")])).allowed,false);
    await assert.rejects(store.consume([bucket("same"),bucket("same")]),/bucket/);
    now += 1000;
    assert.equal((await store.consume([bucket("new")])).allowed,true);
    const results = await Promise.all(Array.from({length:20},()=>store.consume([bucket("new")])));
    assert.equal(results.filter(r=>r.allowed).length,1);
  } finally { store.close(); }
});

test("database write contention and closed storage fail ingress closed", async () => {
  const dir = mkdtempSync(join(tmpdir(),"pmcp-security-"));
  const path = join(dir,"security.sqlite");
  const store = new SqliteRateLimitStore(path);
  const gate = new IngressGate(new RateLimiter(store));
  const lock = new DatabaseSync(path);
  try {
    lock.exec("BEGIN IMMEDIATE");
    const denied = await gate.check("peer");
    assert.equal(denied.status,503);
    lock.exec("ROLLBACK");
    assert.equal(await gate.check("peer"),undefined);
  } finally {
    lock.close();
    store.close();
    rmSync(dir,{recursive:true,force:true});
  }
  assert.equal((await gate.check("peer")).status,503);
});
