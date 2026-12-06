import { test } from 'node:test';
import assert from 'node:assert/strict';
import {scheduler} from '../fixtures/e2e-oauth2/scheduler.mjs';


import {run} from '../fixtures/e2e-oauth2/controller.mjs';
import {continuity} from '../fixtures/e2e-oauth2/continuity.mjs';
import {boundedToken} from '../fixtures/e2e-oauth2/bounded-token.mjs';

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
    identify: async () => { calls.push('identify'); return true; },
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
  assert.deepEqual(calls,['issue','baseline','identify','revoke','wait:5','probe','wait:15','probe','wait:30','probe','wait:60','probe','wait:90','probe','wait:120','probe','wait:180','refresh','revoke','destroy']);
});
test('an unconfirmed issued session stops before the S3 revocation request', async () => {
  const {io,calls} = fixture({identify:async()=>{ calls.push('identify'); return false; }});
  assert.equal((await run(io)).outcome,'failed');
  assert.deepEqual(calls,['issue','baseline','identify','revoke','destroy']);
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
  // S2 belongs to the recovery runner: the controller requests no revocation.
  assert.equal(result.cleanup,false);
  assert.equal(result.destroyed,true);
  assert.deepEqual(calls,['destroy']);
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
  assert.deepEqual(calls,['destroy']);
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
  assert.deepEqual(trace,['destroy']);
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
test('integrated scheduler fails closed beyond approved tolerance',async()=>{
  let t=0;
  const schedule=scheduler(()=>t,async ms=>{t+=ms/1000+0.251;});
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

// --- Offline scheduler: reports actual wake time, never invents timing tolerance (merged from e2e-oauth2-scheduler.test.mjs) ---
test('scheduler uses absolute target and reports overshoot',async()=>{
  let t=10;
  const s=scheduler(()=>t,async ms=>{t+=ms/1000+0.01;});
  const result=await s.waitUntil(15);
  assert.equal(result.target,15);
  assert.ok(result.actual>15);
  assert.ok(result.lateness>0);
});
test('scheduler never sleeps for an already missed target',async()=>{
  const s=scheduler(()=>20,async()=>assert.fail('unexpected sleep'));
  assert.deepEqual(await s.waitUntil(15),{target:15,actual:20,lateness:5});
});
test('scheduler rejects stalled clock',async()=>{
  const s=scheduler(()=>10,async()=>{});
  await assert.rejects(s.waitUntil(15),/did not advance/);
});
test('scheduler rejects backward clock',async()=>{
  let t=10;
  const s=scheduler(()=>t,async()=>{t--;});
  await assert.rejects(s.waitUntil(15),/invalid monotonic/);
});
test('native monotonic scheduler reports actual wake time',async()=>{
  const s=scheduler();
  const target=s.now()+0.005;
  const result=await s.waitUntil(target);
  assert.ok(result.actual>=target);
  assert.ok(result.lateness>=0);
});

// --- Synthetic credential continuity. Never use real OAuth credentials here (merged from e2e-oauth2-continuity.test.mjs) ---
const a=()=>Buffer.from('synthetic-access');
const r=()=>Buffer.from('synthetic-refresh');
test('original access continuity rejects substitution',()=>{
  const c=continuity(a(),r());
  try {assert.equal(c.check('access',a()),true);assert.equal(c.check('access',r()),false);}
  finally {c.dispose();}
});
test('original refresh is consumed at most once',()=>{
  const c=continuity(a(),r());
  try {assert.equal(c.consumeRefresh(a()),false);assert.equal(c.consumeRefresh(r()),true);assert.equal(c.consumeRefresh(r()),false);}
  finally {c.dispose();}
});
test('fingerprints are domain separated and per-run',()=>{
  const x=continuity(a(),a()),y=continuity(a(),a());
  try {assert.notEqual(x.evidence().access,x.evidence().refresh);assert.notEqual(x.evidence().access,y.evidence().access);assert.match(x.evidence().access,/^[0-9a-f]{32}$/);}
  finally {x.dispose();y.dispose();}
});
test('disposal disables continuity and evidence',()=>{
  const c=continuity(a(),r());c.dispose();c.dispose();
  assert.equal(c.check('access',a()),false);assert.equal(c.consumeRefresh(r()),false);assert.throws(()=>c.evidence(),/disposed/);
});

// --- Synthetic token transport contract; never contacts an endpoint (merged from e2e-oauth2-token-timeout.test.mjs) ---
async function tokenRequest(transport, signal) {
  if (signal.aborted) return 'not-started';
  try {
    const result = await boundedToken(signal, transport);
    return ['issued','invalid_grant'].includes(result) ? result : 'ambiguous';
  } catch { return 'ambiguous'; }
}
test('token timeout contract uses a 30-second abort signal', async () => {
  const signal = AbortSignal.timeout(30000);
  assert.equal(await tokenRequest(async received => {
    assert.equal(received,signal); return 'issued';
  },signal),'issued');
});
test('stalled token transport aborts without retry', async () => {
  const controller = new AbortController();
  let calls=0;
  const pending=tokenRequest(async () => {calls++;controller.abort();return new Promise(()=>{});},controller.signal);
  assert.equal(await pending,'ambiguous');
  assert.equal(calls,1);
});
test('pre-aborted token request never calls transport',async()=>{
  const controller=new AbortController();controller.abort();
  assert.equal(await tokenRequest(()=>assert.fail('transport invoked'),controller.signal),'not-started');
});
test('token transport errors are reduced to ambiguous outcome',async()=>{
  assert.equal(await tokenRequest(async()=>{throw Error('synthetic private data');},new AbortController().signal),'ambiguous');
});
test('unknown token response is ambiguous',async()=>{
  assert.equal(await tokenRequest(async()=> 'unknown',new AbortController().signal),'ambiguous');
});
test('explicit invalid_grant is preserved',async()=>{
  assert.equal(await tokenRequest(async()=> 'invalid_grant',new AbortController().signal),'invalid_grant');
});

test('approved dispatch jitter preserves hard first rejection deadline',async()=>{
  let t=0;
  const {io}=fixture({now:()=>t,waitUntil:async target=>{t=target+0.25;},probe:async()=> 'access-rejected'});
  const result=await run(io);
  assert.equal(result.outcome,'simulated-pass');
  assert.equal(result.probes[0].dispatchedAfterRevocation,5.25);
  assert.equal(result.refreshDispatchedAfterRevocation,180.25);
});
test('dispatch tolerance never extends first rejection deadline',async()=>{
  let t=0, count=0;
  const {io}=fixture({now:()=>t,waitUntil:async target=>{t=target+0.01;},probe:async()=> ++count>=4?'access-rejected':'worker-admitted'});
  assert.equal((await run(io)).outcome,'failed');
});
