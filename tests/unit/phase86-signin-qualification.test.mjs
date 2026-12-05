import assert from 'node:assert/strict';
import {test} from 'node:test';
import {listenForPhase86Code} from '../fixtures/phase86-callback.mjs';
import {oauth, redirect} from '../fixtures/phase86-client-wire.mjs';
import {qualifyPhase86Signin} from '../fixtures/phase86-live-composition.mjs';

function synthetic({approved = true, cleanup = true, failBrowser = false, failClose = false} = {}) {
  const calls = [];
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
  };
  return {dependencies, calls, buffer:()=>received};
}

test('signin qualification receives a real loopback callback and erases the code without exchange', async () => {
  const fixture = synthetic();
  assert.deepEqual(await qualifyPhase86Signin(fixture.dependencies),
    {mode:'signin',callback:'received',code:'discarded-unexchanged',browser:'destroyed'});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','destroy']);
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
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','destroy']);
  assert.deepEqual(fixture.buffer(), Buffer.alloc('synthetic-code'.length));
});

test('signin qualification still destroys the browser when closing the listener reports failure', async () => {
  const fixture = synthetic({failClose:true});
  await assert.rejects(qualifyPhase86Signin(fixture.dependencies), {message:'phase86-signin-qualification-failed'});
  assert.deepEqual(fixture.calls, ['preflight','listen','register','browser','close','destroy']);
  assert.deepEqual(fixture.buffer(), Buffer.alloc('synthetic-code'.length));
});
