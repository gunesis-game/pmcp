import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Phase86RecoveryRevocation} from '../../scripts/phase86-recovery-revocation.mjs';

const config = {
  accountId:'a'.repeat(32),
  appId:'11111111-2222-3333-4444-555555555555',
  token:'fixture-token-' + 'b'.repeat(32),
  approved:true,
};
const ack = {success:true, result:null, errors:[], messages:[]};
const json = (body = ack, status = 200) => new Response(JSON.stringify(body), {
  status, headers:{'Content-Type':'application/json; charset=utf-8'}
});
const signal = () => new AbortController().signal;

test('outside recovery posts only to the approved app revoke endpoint and succeeds once', async () => {
  let sends = 0;
  const recovery = new Phase86RecoveryRevocation(config, async (url, options) => {
    sends++;
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/' +
      config.accountId + '/access/apps/' + config.appId + '/revoke_tokens');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(Object.hasOwn(options, 'body'), false);
    assert.deepEqual(options.headers, {Authorization:'Bearer ' + config.token, Accept:'application/json'});
    assert.equal(options.signal.aborted, false);
    return json();
  });
  assert.equal(await recovery.revoke(signal()), true);
  await assert.rejects(recovery.revoke(signal()), {message:'phase86-recovery-attempt-used'});
  assert.equal(sends, 1);
});

test('outside recovery refuses unapproved or malformed configuration before any request', () => {
  for (const patch of [
    {approved:false}, {approved:'true'}, {token:''}, {token:'secret\r\ninvalid'},
    {accountId:'other-account'}, {appId:config.appId + '/revoke_user'}
  ]) {
    assert.throws(() => new Phase86RecoveryRevocation({...config,...patch},
      () => assert.fail('unexpected request')), {message:'phase86-recovery-configuration-rejected'});
  }
});

test('outside recovery rejects redirects, denials, malformed or ambiguous acknowledgement without retry', async () => {
  const responses = [
    () => Response.redirect('https://example.test/', 302),
    () => json(ack, 403),
    () => json({...ack,success:false}),
    () => json({...ack,result:true}),
    () => json({...ack,messages:[{message:config.token}]}),
    () => json({...ack,errors:[{message:config.token}]}),
    () => new Response('unavailable'),
    () => new Response('{', {headers:{'Content-Type':'application/json'}}),
    () => json({...ack,unused:'x'.repeat(8192)}),
    () => { throw Error(config.token); },
  ];
  for (const reply of responses) {
    let attempts = 0;
    const recovery = new Phase86RecoveryRevocation(config, async () => {
      attempts++;
      return reply();
    });
    await assert.rejects(recovery.revoke(signal()), {message:'phase86-recovery-unconfirmed'});
    await assert.rejects(recovery.revoke(signal()), {message:'phase86-recovery-attempt-used'});
    assert.equal(attempts, 1);
  }
});

test('outside recovery honours cancellation both before and during the request', async () => {
  const before = new AbortController();
  before.abort(Error(config.token));
  const unsent = new Phase86RecoveryRevocation(config, () => assert.fail('unexpected request'));
  await assert.rejects(unsent.revoke(before.signal), {message:'phase86-recovery-cancelled'});

  const during = new AbortController();
  const recovery = new Phase86RecoveryRevocation(config, async (_url, options) => {
    await new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
      during.abort(Error(config.token));
    });
  });
  await assert.rejects(recovery.revoke(during.signal), {message:'phase86-recovery-cancelled'});
  await assert.rejects(recovery.revoke(signal()), {message:'phase86-recovery-attempt-used'});
});

test('outside recovery cancels a response body stalled after the headers', async () => {
  const abort = new AbortController();
  let cancelled = false;
  const recovery = new Phase86RecoveryRevocation(config, async () => new Response(new ReadableStream({
    pull() {
      setImmediate(() => abort.abort());
      return new Promise(() => {});
    },
    cancel() { cancelled = true; },
  }), {headers:{'Content-Type':'application/json'}}));
  await assert.rejects(recovery.revoke(abort.signal), {message:'phase86-recovery-cancelled'});
  assert.equal(cancelled, true);
});
