import { test } from 'node:test';
import assert from 'node:assert/strict';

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
  let started = false;
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    let grant;
    try { grant = await boundedToken(io, signal => io.issue(signal)); }
    catch { throw Error('ambiguous-issuance'); }
    if (!grant || !Number.isFinite(grant.expiresIn)) throw Error('ambiguous-issuance');
    const t0 = io.now();
    if (!Number.isFinite(grant.expiresIn) || grant.expiresIn < 600) throw Error('expiry');
    if (await io.baseline() !== 'worker-admitted' || io.now() - t0 > 60) throw Error('baseline');
    const r = io.now();
    if (r - t0 > 120 || await io.revoke() !== true) throw Error('revoke');
    let first = null, consecutive = 0;
    for (const offset of [5,15,30,60,90,120]) {
      await io.waitUntil(r + offset);
      if (io.now() !== r + offset) throw Error('schedule');
      const result = await io.probe();
      if (io.now() >= t0 + grant.expiresIn - 300) throw Error('expiry-margin');
      evidence.probes.push({offset, result});
      if (result === 'access-rejected') {
        first ??= io.now() - r;
        consecutive++;
      } else if (result !== 'worker-admitted' || first !== null) throw Error('probe');
      if (offset === 60 && (first === null || first > 60)) throw Error('deadline');
    }
    if (consecutive < 3) throw Error('sustained');
    await io.waitUntil(r + 180);
    if (io.now() !== r + 180) throw Error('schedule');
    let refresh;
    try { refresh = await boundedToken(io, signal => io.refresh(signal)); }
    catch { throw Error('ambiguous-refresh'); }
    if (refresh === 'ambiguous' || refresh == null) throw Error('ambiguous-refresh');
    if (refresh !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch (error) {
    evidence.outcome = 'failed';
    evidence.ambiguous = ['ambiguous-issuance','ambiguous-refresh'].includes(error.message);
    if (evidence.ambiguous) evidence.assessmentRequired = true;
  } finally {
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
    issue: async () => { calls.push('issue'); return {expiresIn:900}; },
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
