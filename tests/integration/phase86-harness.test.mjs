import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulate} from '../fixtures/phase86-harness.mjs';
import {reducedEvidence} from '../fixtures/phase86-evidence.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const ready={singlePrincipal:true,inactive:true,configVerified:true,clockVerified:true,cleanupReady:true};
test('unified offline harness completes synthetic acceptance and cleanup',async()=>{
  const result=await simulate(ready);
  assert.equal(result.mode,'synthetic-only');
  assert.equal(result.evidence.outcome,'simulated-pass');
  assert.equal(result.evidence.cleanup,true);
  assert.equal(result.evidence.destroyed,true);
  assert.deepEqual(result.counts,{issued:1,refreshed:1,revoked:2,destroyed:1,probes:6});
});
test('unified offline harness fails closed for each missing preflight check',async()=>{
  for(const key of Object.keys(ready)){
    const result=await simulate({...ready,[key]:false});
    assert.equal(result.preflight,false);
    assert.equal(result.evidence.outcome,'failed');
    assert.deepEqual(result.counts,{issued:0,refreshed:0,revoked:0,destroyed:0,probes:0});
  }
});
test('unified offline harness never echoes supplied input',async()=>{
  const result=await simulate({...ready,extra:'private-synthetic-marker'});
  assert.ok(!JSON.stringify(result).includes('private-synthetic-marker'));
  assert.ok(!JSON.stringify(result).includes('synthetic-access'));
  assert.ok(!JSON.stringify(result).includes('synthetic-refresh'));
});

test('integrated provenance rejects generic baseline before probes',async()=>{
  const result=await simulate({...ready,invalidBaseline:true});
  assert.equal(result.evidence.outcome,'failed');
  assert.equal(result.counts.probes,0);
  assert.equal(result.evidence.cleanup,true);
});
test('integrated provenance rejects generic 401 without refresh',async()=>{
  const result=await simulate({...ready,invalidRejection:true});
  assert.equal(result.evidence.outcome,'failed');
  assert.equal(result.counts.refreshed,0);
  assert.equal(result.evidence.cleanup,true);
});
test('integrated provenance classifies unexpected refresh as ambiguous',async()=>{
  const result=await simulate({...ready,invalidRefresh:true});
  assert.equal(result.evidence.outcome,'failed');
  assert.equal(result.evidence.assessmentRequired,true);
  assert.equal(result.counts.refreshed,1);
  assert.equal(result.evidence.cleanup,true);
});

// --- Reduced synthetic evidence projection (merged from phase86-evidence.test.mjs) ---
test('synthetic evidence never claims live qualification',async()=>{
  const result=await simulate({singlePrincipal:true,inactive:true,configVerified:true,clockVerified:true,cleanupReady:true});
  const e=reducedEvidence(result);
  assert.equal(e.outcome,'simulated-pass');
  assert.equal(e.authorization,'not-used');
  assert.equal(e.criteria.S4,'pending');
  assert.equal(e.criteria.S5,'pending');
  assert.equal(e.liveEvidence.configurationDigests,null);
  assert.equal(e.probes.length,6);
});
test('evidence projection excludes arbitrary input and malformed fingerprints',()=>{
  const e=reducedEvidence({preflight:true,evidence:{probes:[{offset:5,result:'private-marker'}],fingerprints:{access:'private-marker'},outcome:'private-marker',extra:'private-marker'}});
  assert.equal(e.fingerprints.access,null);
  assert.equal(e.probes[0].result,'unexpected');
  assert.equal(e.outcome,'failed');
  assert.ok(!JSON.stringify(e).includes('private-marker'));
});
test('failed preflight does not invent observed probes or cleanup',async()=>{
  const e=reducedEvidence(await simulate());
  assert.ok(e.probes.every(p=>p.result==='not-observed'));
  assert.deepEqual(e.cleanup,{revocation:false,destruction:false});
  assert.equal(e.outcome,'failed');
});

// --- Offline operator rehearsal entry point (merged from phase86-offline.test.mjs) ---
const script=fileURLToPath(new URL('../../scripts/phase86-offline.mjs',import.meta.url));
test('offline entry point emits only synthetic evidence',()=>{
  const r=spawnSync(process.execPath,[script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0);
  const e=JSON.parse(r.stdout);
  assert.equal(e.mode,'synthetic-only');
  assert.equal(e.authorization,'not-used');
  assert.equal(e.criteria.S4,'pending');
  assert.equal(e.outcome,'simulated-pass');
});
test('offline entry point refuses live mode and does not echo input',()=>{
  const r=spawnSync(process.execPath,[script,'--live','synthetic-private-marker'],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,2);
  assert.equal(r.stdout,'');
  assert.ok(!r.stderr.includes('synthetic-private-marker'));
});

test('integrated callback rejects wrong state before token exchange',async()=>{
  const result=await simulate({...ready,invalidCallback:true});
  assert.equal(result.evidence.outcome,'failed');
  assert.equal(result.counts.issued,0);
  assert.equal(result.counts.refreshed,0);
});
test('unacknowledged synthetic administrative operation stops probes and performs cleanup',async()=>{
  const result=await simulate({...ready,unacknowledgedRevoke:true});
  assert.equal(result.evidence.outcome,'failed');
  assert.equal(result.counts.revoked,2);
  assert.equal(result.counts.probes,0);
  assert.equal(result.evidence.cleanup,true);
});
