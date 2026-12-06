import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';

// Offline scheduler; no live timing tolerance implied.
export function scheduler(clock=()=>performance.now()/1000, pause=ms=>sleep(ms)) {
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
