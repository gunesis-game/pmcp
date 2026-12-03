import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulate} from './fixtures/phase86-harness.mjs';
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
