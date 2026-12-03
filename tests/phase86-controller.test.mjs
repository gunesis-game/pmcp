import { test } from 'node:test';
import assert from 'node:assert/strict';
import {scheduler} from './fixtures/phase86-scheduler.mjs';


import {run} from './fixtures/phase86-controller.mjs';

// Offline controller experiment. Synthetic transport only; no live adapter.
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

test('probe deadlines are anchored to revocation request despite acknowledgement delay',async()=>{
  let t=0,revokes=0;
  const targets=[];
  const {io}=fixture({now:()=>t,revoke:async()=>{if(++revokes===1)t+=2;return true;},waitUntil:async target=>{targets.push(target);t=Math.max(t,target);}});
  assert.equal((await run(io)).outcome,'simulated-pass');
  assert.deepEqual(targets,[5,15,30,60,90,120,180]);
});
test('late revocation acknowledgement cannot shift first probe deadline',async()=>{
  let t=0;
  const {io,calls}=fixture({now:()=>t,revoke:async()=>{t+=6;return true;},waitUntil:async target=>{t=Math.max(t,target);}});
  const result=await run(io);
  assert.equal(result.outcome,'failed');
  assert.equal(result.cleanup,true);
  assert.ok(!calls.includes('probe'));
});
