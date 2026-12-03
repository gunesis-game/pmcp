import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulate} from './fixtures/phase86-harness.mjs';
import {reducedEvidence} from './fixtures/phase86-evidence.mjs';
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
