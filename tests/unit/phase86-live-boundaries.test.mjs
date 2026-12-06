import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workflowMailboxFingerprint} from '../../scripts/phase86-access-api.mjs';
import {identifyBudget, phase86Boundaries, pinSubject, revokeBudget} from '../../scripts/phase86-live-boundaries.mjs';

const credentials = () => ({PMCP_PHASE86_GMAIL_ADDRESS:'phase86.fixture@gmail.com',
  PMCP_PHASE86_GMAIL_APP_PASSWORD:'abcd efgh ijkl mnop'});
const preflight = async () => true;

function fakes() {
  const calls = [];
  const browser = {start:async signal => { calls.push('start'); assert.ok(signal instanceof AbortSignal); return {port:1, session:'s'}; },
    destroy:async () => { calls.push('destroy'); return true; }};
  const channel = {request:async (kind, ms) => { calls.push([kind, ms]); return true; }};
  const signin = driver => ({authorize:async (url, mailbox, signal) => { calls.push(['authorize', driver, url, mailbox]); }});
  return {calls, browser, channel, signin};
}

test('live boundaries route sign-in through the owned browser and S1/S3 through the channel', async () => {
  const env = credentials();
  const {calls, browser, channel, signin} = fakes();
  const boundaries = phase86Boundaries({env, preflight, mode:'live', browser, channel, signin});
  // The credentials leave the environment as soon as they are taken.
  assert.deepEqual(env, {});
  assert.equal(boundaries.preflight, preflight);
  await boundaries.authorizeBrowser('https://example.test/authorize', new AbortController().signal);
  assert.equal(await boundaries.identify(), true);
  assert.equal(await boundaries.revoke(), true);
  assert.equal(await boundaries.destroy(), true);
  assert.deepEqual(calls, ['start',
    ['authorize', {port:1, session:'s'}, 'https://example.test/authorize', {mailbox:'phase86.fixture@gmail.com',
      appPassword:'abcdefghijklmnop', mailboxFingerprint:workflowMailboxFingerprint, subject:pinSubject}],
    ['issued', identifyBudget], ['revoke', revokeBudget], 'destroy']);
  assert.equal(pinSubject, 'Cloudflare Access login code for pmcp.gunesis.net');
  assert.ok(revokeBudget <= 5000 && identifyBudget < 120000);
});

test('signin boundaries have no revocation requests and need no channel', () => {
  const {browser, signin} = fakes();
  const boundaries = phase86Boundaries({env:credentials(), preflight, mode:'signin', browser, signin});
  assert.equal(boundaries.identify, undefined);
  assert.equal(boundaries.revoke, undefined);
});

test('refuses a missing preflight, an unknown mode or malformed credentials', () => {
  const {browser, channel, signin} = fakes();
  for (const options of [{preflight:undefined}, {mode:'dry'}]) {
    assert.throws(() => phase86Boundaries({env:credentials(), preflight, mode:'live', browser, channel, signin, ...options}),
      {message:'phase86-boundaries-rejected'});
  }
  assert.throws(() => phase86Boundaries({env:{...credentials(), PMCP_PHASE86_GMAIL_APP_PASSWORD:'short'}, preflight,
    mode:'live', browser, channel, signin}), {message:'phase86-mailbox-configuration-rejected'});
});

test('signin checks the signed-in browser token\'s email claim and erases the token', async () => {
  const {browser, signin} = fakes();
  let token;
  const withToken = driver => ({...signin(driver), readAccessToken:async signal => {
    assert.ok(signal instanceof AbortSignal);
    token = Buffer.from('header.payload.signature');
    return token;
  }});
  const reports = [];
  const certs = async (send, signal) => { assert.equal(send, fetch); assert.ok(signal instanceof AbortSignal); return ['key']; };
  const ok = phase86Boundaries({env:credentials(), preflight, mode:'signin', browser, signin:withToken,
    report:label => reports.push(label), certs, check:(value, keys) => {
      assert.deepEqual(keys, ['key']);
      assert.equal(value.toString(), 'header.payload.signature');
      return 'gmail-email-claim';
    }});
  await assert.rejects(ok.inspectAssertion(AbortSignal.timeout(1000)), {message:'phase86-assertion-rejected'});
  await ok.authorizeBrowser('https://example.test/authorize', AbortSignal.timeout(1000));
  assert.equal(await ok.inspectAssertion(AbortSignal.timeout(1000)), 'gmail-email-claim');
  assert.deepEqual(token, Buffer.alloc(token.length));
  assert.deepEqual(reports, ['browser-starting', 'browser-ready', 'assertion-email-claim-gmail']);

  for (const [failure, label] of [[Error('assertion-email-not-gmail'), 'assertion-email-not-gmail'],
    [Error('sensitive provider detail'), 'assertion-rejected']]) {
    const labels = [];
    const bad = phase86Boundaries({env:credentials(), preflight, mode:'signin', browser, signin:withToken,
      report:label => labels.push(label), certs, check:() => { throw failure; }});
    await bad.authorizeBrowser('https://example.test/authorize', AbortSignal.timeout(1000));
    await assert.rejects(bad.inspectAssertion(AbortSignal.timeout(1000)), {message:'phase86-assertion-rejected'});
    assert.equal(labels.at(-1), label);
    assert.deepEqual(token, Buffer.alloc(token.length));
  }
  assert.equal(phase86Boundaries({env:credentials(), preflight, mode:'live', browser, channel:{}, signin}).inspectAssertion,
    undefined);
});
