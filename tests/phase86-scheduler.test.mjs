import {test} from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';

// Offline scheduler: reports actual wake time, never invents timing tolerance.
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
