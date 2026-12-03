import { test } from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
function scheduler(clock=()=>performance.now()/1000, pause=ms=>sleep(ms)) {
  let previous=-Infinity;
  function now() {
    const t=clock();
    if(!Number.isFinite(t)||t<previous) throw Error('invalid monotonic clock');
    previous=t;return t;
  }
  return {now,async waitUntil(target) {
    if(!Number.isFinite(target)) throw Error('invalid target');
    const start=now();
    let actual=start;
    while(actual<target) {
      await pause(Math.ceil((target-actual)*1000));
      const next=now();
      if(next<=actual) throw Error('clock did not advance');
      actual=next;
    }
    return {target,actual,lateness:actual-target};
  }};
}

import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

// Offline controller experiment. Synthetic transport only; no live adapter.
async function boundedToken(io, operation) {
  const signal = io.tokenSignal();
  if (signal.aborted) throw Error('aborted');
  let listener;
  const abort = new Promise((_, reject) => {
    listener = () => reject(Error('aborted'));
    signal.addEventListener('abort', listener, {once:true});
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      if (signal.aborted) throw Error('aborted');
      return operation(signal);
    }), abort]);
  } finally { signal.removeEventListener('abort', listener); }
}
async function run(io) {
  const evidence = { probes: [], cleanup: false, destroyed: false };
  let started = false, key, accessDigest, refreshDigest, grant;
  let lastTime = -Infinity;
  const now = () => {
    const value = io.now();
    if (!Number.isFinite(value) || value < lastTime) throw Error('clock');
    lastTime = value;
    return value;
  };
  const digest = (kind, value) => createHmac('sha256', key).update(kind).update('\0').update(value).digest();
  const matches = (kind, value, original) => {
    if (!Buffer.isBuffer(value)) return false;
    const candidate = digest(kind,value);
    try { return timingSafeEqual(candidate,original); } finally { candidate.fill(0); }
  };
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    try { grant = await boundedToken(io, signal => io.issue(signal)); }
    catch { throw Error('ambiguous-issuance'); }
    if (!grant || !Number.isFinite(grant.expiresIn)) throw Error('ambiguous-issuance');
    const t0 = now();
    if (!Buffer.isBuffer(grant.access) || !Buffer.isBuffer(grant.refresh)) throw Error('ambiguous-issuance');
    key = randomBytes(32);
    accessDigest = digest('access',grant.access);
    refreshDigest = digest('refresh',grant.refresh);
    evidence.fingerprints = {access:accessDigest.subarray(0,16).toString('hex'),refresh:refreshDigest.subarray(0,16).toString('hex')};
    if (!Number.isFinite(grant.expiresIn) || grant.expiresIn < 600) throw Error('expiry');
    if (!matches('access',grant.access,accessDigest)) throw Error('continuity');
    if (await io.baseline(grant.access) !== 'worker-admitted' || now() - t0 > 60) throw Error('baseline');
    if (now() - t0 > 120 || await io.revoke() !== true) throw Error('revoke');
    const r = now();
    if (r - t0 > 120) throw Error('revoke-deadline');
    let first = null, consecutive = 0;
    for (const offset of [5,15,30,60,90,120]) {
      await io.waitUntil(r + offset);
      if (now() !== r + offset) throw Error('schedule');
      if (!matches('access',grant.access,accessDigest)) throw Error('continuity');
      const result = await io.probe(grant.access);
      if (now() >= t0 + grant.expiresIn - 300) throw Error('expiry-margin');
      evidence.probes.push({offset, result: ['access-rejected','worker-admitted'].includes(result) ? result : 'unexpected'});
      if (result === 'access-rejected') {
        first ??= now() - r;
        consecutive++;
      } else if (result !== 'worker-admitted' || first !== null) throw Error('probe');
      if (offset === 60 && (first === null || first > 60)) throw Error('deadline');
    }
    if (consecutive < 3) throw Error('sustained');
    await io.waitUntil(r + 180);
    if (now() !== r + 180) throw Error('schedule');
    if (!matches('refresh',grant.refresh,refreshDigest)) throw Error('continuity');
    let refresh;
    try { refresh = await boundedToken(io, signal => io.refresh(signal,grant.refresh)); }
    catch { throw Error('ambiguous-refresh'); }
    if (refresh === 'ambiguous' || refresh == null) throw Error('ambiguous-refresh');
    if (refresh !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch (error) {
    evidence.outcome = 'failed';
    evidence.ambiguous = ['ambiguous-issuance','ambiguous-refresh'].includes(error instanceof Error ? error.message : '');
    if (evidence.ambiguous) evidence.assessmentRequired = true;
  } finally {
    key?.fill(0); accessDigest?.fill(0); refreshDigest?.fill(0);
    if (Buffer.isBuffer(grant?.access)) grant.access.fill(0);
    if (Buffer.isBuffer(grant?.refresh)) grant.refresh.fill(0);
    if (started) {
      try { evidence.cleanup = await io.revoke() === true; } catch {}
      try { evidence.destroyed = await io.destroy() === true; } catch {}
      if (!evidence.cleanup || !evidence.destroyed) evidence.outcome = 'failed';
    }
  }
  return evidence;
}
function fixture(overrides = {}) {
  let clock = 0, probes = 0;
  const calls = [];
  const io = {
    now: () => clock,
    tokenSignal: () => AbortSignal.timeout(30000),
    waitUntil: async t => { calls.push('wait:' + t); clock = t; },
    preflight: async () => true,
    issue: async () => { calls.push('issue'); return {expiresIn:900,access:Buffer.from('synthetic-access'),refresh:Buffer.from('synthetic-refresh')}; },
    baseline: async () => { calls.push('baseline'); return 'worker-admitted'; },
    revoke: async () => { calls.push('revoke'); return true; },
    probe: async () => { calls.push('probe'); return ++probes >= 4 ? 'access-rejected' : 'worker-admitted'; },
    refresh: async () => { calls.push('refresh'); return 'invalid_grant'; },
    destroy: async () => { calls.push('destroy'); return true; },
    ...overrides
  };
  return {io,calls};
}
test('offline controller runs exact sequence and cleanup', async () => {
  const {io,calls} = fixture();
  assert.equal((await run(io)).outcome,'simulated-pass');
  assert.deepEqual(calls,['issue','baseline','revoke','wait:5','probe','wait:15','probe','wait:30','probe','wait:60','probe','wait:90','probe','wait:120','probe','wait:180','refresh','revoke','destroy']);
});
test('failed preflight never starts issuance or revocation', async () => {
  const {io,calls} = fixture({preflight:async()=>false});
  assert.equal((await run(io)).outcome,'failed');
  assert.deepEqual(calls,[]);
});
for (const [name,overrides] of [
  ['issuance exception',{issue:async()=>{throw Error('synthetic');}}],
  ['baseline denial',{baseline:async()=> 'denied'}],
  ['missed deadline',{probe:async()=> 'worker-admitted'}],
  ['refresh success',{refresh:async()=> 'success'}],
  ['clock schedule failure',{waitUntil:async()=>{}}],
  ['revocation exception',{revoke:async()=>{throw Error('synthetic');}}],
  ['destruction failure',{destroy:async()=>false}],
]) {
  test('offline controller fails closed: '+name,async()=>{
    const {io,calls}=fixture(overrides);
    let destroyed=0;
    const original=io.destroy;
    io.destroy=async()=>{destroyed++;return original();};
    assert.equal((await run(io)).outcome,'failed');
    assert.equal(destroyed,1);
    if(name!=='refresh success' && name!=='destruction failure') assert.ok(!calls.includes('refresh'));
  });
}

test('ambiguous issuance is classified without retry or baseline', async () => {
  let attempts = 0;
  const {io,calls} = fixture({issue:async()=>{attempts++;throw Error('private synthetic detail');}});
  const result = await run(io);
  assert.equal(attempts,1);
  assert.equal(result.ambiguous,true);
  assert.equal(result.assessmentRequired,true);
  assert.equal(result.cleanup,true);
  assert.equal(result.destroyed,true);
  assert.deepEqual(calls,['revoke','destroy']);
  assert.ok(!JSON.stringify(result).includes('private synthetic detail'));
});
test('ambiguous refresh is classified without retry', async () => {
  let attempts = 0;
  const {io} = fixture({refresh:async()=>{attempts++;throw Error('synthetic timeout');}});
  const result = await run(io);
  assert.equal(attempts,1);
  assert.equal(result.outcome,'failed');
  assert.equal(result.assessmentRequired,true);
  assert.equal(result.cleanup,true);
});
test('malformed issuance stops before baseline', async () => {
  const {io,calls} = fixture({issue:async()=>null});
  assert.equal((await run(io)).ambiguous,true);
  assert.deepEqual(calls,['revoke','destroy']);
});

test('controller aborts stalled issuance and performs cleanup once', async () => {
  const controller = new AbortController();
  let calls = 0;
  const {io,calls: trace} = fixture({
    tokenSignal:()=>controller.signal,
    issue:async signal=>{assert.equal(signal,controller.signal);calls++;controller.abort();return new Promise(()=>{});}
  });
  const result = await run(io);
  assert.equal(calls,1);
  assert.equal(result.ambiguous,true);
  assert.equal(result.outcome,'failed');
  assert.deepEqual(trace,['revoke','destroy']);
});
test('controller aborts stalled refresh without retry', async () => {
  const controller = new AbortController();
  let calls=0;
  const {io} = fixture({
    tokenSignal:()=>controller.signal,
    refresh:async signal=>{assert.equal(signal,controller.signal);calls++;controller.abort();return new Promise(()=>{});}
  });
  const result=await run(io);
  assert.equal(calls,1);
  assert.equal(result.ambiguous,true);
  assert.equal(result.cleanup,true);
  assert.equal(result.destroyed,true);
});

test('controller rejects access substitution before next probe', async()=>{
  const {io}=fixture({baseline:async access=>{access.fill(0);return 'worker-admitted';}});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.probes.length,0);
  assert.equal(result.cleanup,true);
});
test('controller rejects original refresh substitution',async()=>{
  const grant={expiresIn:900,access:Buffer.from('synthetic-access'),refresh:Buffer.from('synthetic-refresh')};
  const {io,calls}=fixture({issue:async()=>grant,baseline:async()=>{grant.refresh.fill(0);return 'worker-admitted';}});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.probes.length,6);
  assert.ok(!calls.includes('refresh'));
  assert.equal(result.cleanup,true);
});

test('controller rejects nonfinite monotonic clock',async()=>{
  const {io}=fixture({now:()=>NaN});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
});
test('controller rejects backward monotonic clock',async()=>{
  let t=100;
  const {io}=fixture({now:()=>t--});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
});
test('revocation completion must meet the 120-second deadline',async()=>{
  let t=0;
  const {io,calls}=fixture({now:()=>t,revoke:async()=>{t=121;return true;}});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
  assert.ok(!calls.includes('probe'));
});

test('unexpected probe payload is never recorded verbatim',async()=>{
  const {io}=fixture({probe:async()=> 'private synthetic payload'});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.probes[0].result,'unexpected');
  assert.ok(!JSON.stringify(result).includes('private synthetic payload'));
});
test('nonstandard exception still produces sanitized failure',async()=>{
  const {io}=fixture({baseline:async()=>{throw null;}});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
});
test('controller clears owned synthetic credential buffers',async()=>{
  const grant={expiresIn:900,access:Buffer.from('synthetic-access'),refresh:Buffer.from('synthetic-refresh')};
  const {io}=fixture({issue:async()=>grant});
  assert.equal((await run(io)).outcome,'simulated-pass');
  assert.ok(grant.access.every(v=>v===0));
  assert.ok(grant.refresh.every(v=>v===0));
});

test('integrated absolute scheduler preserves synthetic probe sequence',async()=>{
  let t=0;
  const schedule=scheduler(()=>t,async ms=>{t+=ms/1000;});
  const {io}=fixture({now:schedule.now,waitUntil:schedule.waitUntil});
  const result=await run(io);
  assert.equal(result.outcome,'simulated-pass');
  assert.deepEqual(result.probes.map(p=>p.offset),[5,15,30,60,90,120]);
});
test('integrated scheduler fails closed on late wake without tolerance',async()=>{
  let t=0;
  const schedule=scheduler(()=>t,async ms=>{t+=ms/1000+0.01;});
  const {io,calls}=fixture({now:schedule.now,waitUntil:schedule.waitUntil});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
  assert.equal(result.destroyed,true);
  assert.ok(!calls.includes('probe'));
});
