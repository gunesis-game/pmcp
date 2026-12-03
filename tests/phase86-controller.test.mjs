import { test } from 'node:test';
import assert from 'node:assert/strict';

// Offline controller experiment. Synthetic transport only; no live adapter.
async function run(io) {
  const evidence = { probes: [], cleanup: false, destroyed: false };
  let started = false;
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    const grant = await io.issue();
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
    if (await io.refresh() !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch {
    evidence.outcome = 'failed';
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
