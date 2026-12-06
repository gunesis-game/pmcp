import {test} from 'node:test';
import assert from 'node:assert/strict';
import {listenForCallbackCode} from '../fixtures/e2e-oauth2/callback.mjs';

const state = 'a'.repeat(43);
const issuer = 'https://black-surf-581c.cloudflareaccess.com';
const route = '/pmcp-oauth/callback?code=dummy-code&state=';

test('e2e-oauth2 loopback callback rejects bad state and releases one code after clean landing', async () => {
  const receiver = await listenForCallbackCode(state, {port:0});
  const pending = receiver.takeCode();
  try {
    await assert.rejects(receiver.takeCode(), /callback-consumer-budget/);
    for (const path of [
      route+'wrong',
      route+state+'&state='+state,
      route+state+'&iss=https%3A%2F%2Fother.example'
    ]) {
      const bad = await fetch(receiver.origin + path, {redirect:'manual'});
      assert.equal(bad.status,303);
      assert.equal(bad.headers.get('location'),'/pmcp-oauth/rejected');
      await bad.text();
    }
    const premature = await fetch(receiver.origin+'/pmcp-oauth/done');
    assert.equal(premature.status,404);
    await premature.text();
    const callback = await fetch(receiver.origin+route+state+'&iss='+encodeURIComponent(issuer), {redirect:'manual'});
    assert.equal(callback.status,303);
    assert.equal(callback.headers.get('location'),'/pmcp-oauth/done');
    assert.equal(callback.headers.get('cache-control'),'no-store');
    assert.equal(callback.headers.get('referrer-policy'),'no-referrer');
    await callback.text();

    const duplicate = await fetch(receiver.origin+route+state, {redirect:'manual'});
    assert.equal(duplicate.headers.get('location'),'/pmcp-oauth/rejected');
    await duplicate.text();
    const landing = await fetch(receiver.origin+'/pmcp-oauth/done');
    assert.equal(landing.status,200);
    assert.doesNotMatch(await landing.text(), /dummy-code/);
    const code = await pending;
    assert.equal(code.toString(),'dummy-code');
    code.fill(0);
  } finally {
    receiver.close();
    await pending.catch(()=>{});
  }
});

test('e2e-oauth2 loopback callback abort discards a code before a clean landing', async () => {
  const abort = new AbortController();
  const receiver = await listenForCallbackCode(state, {port:0,signal:abort.signal});
  const unavailable = assert.rejects(receiver.takeCode(), /callback-unavailable/);
  try {
    const callback = await fetch(receiver.origin+route+state, {redirect:'manual'});
    assert.equal(callback.status,303);
    await callback.text();
    abort.abort();
    await unavailable;
  } finally {
    receiver.close();
    await unavailable;
  }
});
