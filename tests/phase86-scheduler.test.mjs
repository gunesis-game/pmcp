import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scheduler} from './fixtures/phase86-scheduler.mjs';

// Offline scheduler: reports actual wake time, never invents timing tolerance.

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
