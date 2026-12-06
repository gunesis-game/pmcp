import assert from 'node:assert/strict';
import {test} from 'node:test';
import {listenForPhase86Code} from '../fixtures/phase86-callback.mjs';
import {oauth, redirect} from '../fixtures/phase86-client-wire.mjs';
import {discardIssuance, qualifyPhase86Signin} from '../fixtures/phase86-live-composition.mjs';

// A fake monotonic clock: each wait lands the given lateness (seconds) after its target.
function fakeClock(lateness = 0.0625) {
  let t = 1000;
  return {now:() => t, waitUntil:async target => { t = Math.max(t, target + lateness); }};
}

function synthetic({approved = true, cleanup = true, failBrowser = false, failClose = false,
  assertion = 'gmail-email-claim', lateness} = {}) {
  const calls = [];
  const reports = [];
  let origin, received;
  const dependencies = {
    preflight: async request => {
      assert.deepEqual(request, {redirect});
      calls.push('preflight');
      return approved;
    },
    listen: async (state, {signal}) => {
      calls.push('listen');
      const listener = await listenForPhase86Code(state, {port:0, signal, timeout:2000});
      origin = listener.origin;
      return {
        async takeCode() {
          received = await listener.takeCode();
          return received;
        },
        close() {
          calls.push('close');
          listener.close();
          if (failClose) throw Error('synthetic-sensitive-cleanup-value');
        },
      };
    },
    send: async req => {
      assert.equal(req.url, oauth + 'registration');
      assert.equal(req.method, 'POST');
      calls.push('register');
      return {status:201,redirected:false,body:{...JSON.parse(req.body),client_id:'synthetic-client'}};
    },
    authorizeBrowser: async (url, signal) => {
      calls.push('browser');
      if (failBrowser) throw Error('synthetic-sensitive-value');
      const state = new URL(url).searchParams.get('state');
      const callback = new URL('/pmcp-oauth/callback', origin);
      callback.search = new URLSearchParams({code:'synthetic-code',state}).toString();
      const result = await fetch(callback, {signal});
      assert.equal(result.status, 200);
      await result.text();
    },
    destroy: async () => {
      calls.push('destroy');
      return cleanup;
    },
    inspectAssertion: async signal => {
      assert.ok(signal instanceof AbortSignal);
      // The code is already erased when the token is read.
      assert.deepEqual(received, Buffer.alloc('synthetic-code'.length));
      calls.push('assertion');
      if (assertion instanceof Error) throw assertion;
      return assertion;
    },
    clock: fakeClock(lateness),
    report: label => reports.push(label),
  };
  return {dependencies, calls, reports, buffer:()=>received};
}

test('signin qualification receives a real loopback callback and erases the code without exchange', async () => {
  const fixture = synthetic();
  assert.deepEqual(await qualifyPhase86Signin(fixture.dependencies),
    {mode:'signin',callback:'received',code:'discarded-unexchanged',browser:'destroyed',
      assertion:'gmail-email-claim',dispatch:{dispatches:7,maxLatenessMs:63}});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','assertion','destroy']);
  assert.deepEqual(fixture.reports, ['dispatch-timing-within-250ms']);
  assert.deepEqual(fixture.buffer(), Buffer.alloc('synthetic-code'.length));
});

test('signin qualification stops before registration when preflight is denied', async () => {
  const fixture = synthetic({approved:false});
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(fixture.calls, ['preflight']);
});

test('signin qualification closes the listener and destroys a started browser after failure', async () => {
  const fixture = synthetic({failBrowser:true});
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','destroy']);
});

test('signin qualification withholds success when browser cleanup is unconfirmed', async () => {
  const fixture = synthetic({cleanup:false});
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','assertion','destroy']);
  assert.deepEqual(fixture.buffer(), Buffer.alloc('synthetic-code'.length));
});

test('signin qualification still destroys the browser when closing the listener reports failure', async () => {
  const fixture = synthetic({failClose:true});
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','assertion','destroy']);
  assert.deepEqual(fixture.buffer(), Buffer.alloc('synthetic-code'.length));
});

test('signin qualification fails without the Gmail email claim and still destroys the browser', async () => {
  for (const assertion of [Error('phase86-assertion-rejected'), 'something-else']) {
    const fixture = synthetic({assertion});
    await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
    assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','assertion','destroy']);
    assert.deepEqual(fixture.reports, []);
  }
});

test('signin qualification fails when a dispatch lands outside the 250 ms tolerance', async () => {
  const late = synthetic({lateness:0.251});
  await assert.rejects(qualifyPhase86Signin(late.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(late.reports, ['dispatch-timing-late']);
  assert.deepEqual(late.calls.at(-1), 'destroy');
  const edge = synthetic({lateness:0.25});
  assert.equal((await qualifyPhase86Signin(edge.dependencies)).dispatch.maxLatenessMs, 250);
});

test('signin qualification requires the email claim boundary', async () => {
  const fixture = synthetic();
  delete fixture.dependencies.inspectAssertion;
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-boundaries-required'});
  assert.deepEqual(fixture.calls, []);
});

test('the S2 drill exchanges the code once, wipes the grant unread and reports an ambiguous issuance', async () => {
  const access = Buffer.from('fixture-access');
  const refresh = Buffer.from('fixture-refresh');
  const calls = [];
  const exchange = discardIssuance(async (...args) => { calls.push(args); return {access, refresh, expiresIn:3600}; });
  await assert.rejects(exchange('code', 'verifier', 'signal'), {message:'ambiguous-issuance'});
  assert.deepEqual(calls, [['code', 'verifier', 'signal']]);
  assert.ok(access.every(byte => byte === 0) && refresh.every(byte => byte === 0));
  // A failed exchange is ambiguous too, and is not retried.
  let attempts = 0;
  const failing = discardIssuance(async () => { attempts++; throw Error('private detail'); });
  await assert.rejects(failing('code', 'verifier'), {message:'ambiguous-issuance'});
  assert.equal(attempts, 1);
});
