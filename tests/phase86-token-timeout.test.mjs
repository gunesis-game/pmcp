import {test} from 'node:test';
import assert from 'node:assert/strict';

// Synthetic token transport contract; never contacts an endpoint.
async function tokenRequest(transport, signal) {
  if (signal.aborted) return 'not-started';
  let listener;
  const aborted = new Promise(resolve => {
    listener = () => resolve('ambiguous');
    signal.addEventListener('abort', listener, {once:true});
  });
  try {
    return await Promise.race([
      Promise.resolve().then(async () => {
        if (signal.aborted) return 'not-started';
        try {
          const result = await transport(signal);
          return ['issued','invalid_grant'].includes(result) ? result : 'ambiguous';
        } catch { return 'ambiguous'; }
      }),
      aborted
    ]);
  } finally { signal.removeEventListener('abort', listener); }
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
