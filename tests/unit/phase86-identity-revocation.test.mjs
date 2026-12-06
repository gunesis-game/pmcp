import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {Phase86IdentityRevocation} from '../../scripts/phase86-identity-revocation.mjs';

const root = 'https://api.cloudflare.com/client/v4/accounts/2c1e8817191be535196115848daf074b';
const appId = '39aed661-78a9-4f2f-a85c-52d46b12dfc3';
const token = 'fixture-token-' + 'c'.repeat(32);
const workflow = 'phase86.workflow@gmail.com';
const operator = 'phase86.operator@gmail.com';
const sha = value => createHash('sha256').update(value).digest('hex');
const policyToken = 'fixture-policy-token-' + 'd'.repeat(32);
const config = {token, policyToken, appId, approved:true, workflowFingerprint:sha(workflow)};
const workflowId = '11111111-2222-4333-8444-555555555555';
const operatorId = '66666666-7777-4888-8999-000000000000';
const signal = () => new AbortController().signal;
const json = (result, extra = {}) => new Response(JSON.stringify({success:true,errors:[],messages:[],result,...extra}),
  {headers:{'Content-Type':'application/json'}});
const app = emails => ({id:appId, policies:[{decision:'allow',reusable:true,precedence:1,
  include:emails.map(email => ({email:{email}})),require:[],exclude:[]}]});
const session = (nonce, uid = appId) => ({expiration:1, name:'s', metadata:{nonce, iat:1, expires:2, ttl:3,
  apps:{a:{hostname:'pmcp.example', name:'pmcp', type:'mcp', uid}}}});

function provider(overrides = {}) {
  const calls = [];
  const routes = {
    ['GET ' + root + '/access/apps/' + appId]:() => json(app([operator, workflow])),
    ['GET ' + root + '/access/users?per_page=1000']:() => json([
      {id:workflowId, email:workflow}, {id:operatorId, email:operator}, {id:'99999999-9999-4999-8999-999999999999', email:'other@gmail.com'},
    ]),
    ['GET ' + root + '/access/users/' + workflowId + '/active_sessions']:() => json([session('w-1'), session('w-2', 'other-app')]),
    ['GET ' + root + '/access/users/' + operatorId + '/active_sessions']:() => json([session('o-1')]),
    ['POST ' + root + '/access/organizations/revoke_user']:() => json(true),
    ...overrides,
  };
  const send = async (url, options) => {
    const key = options.method + ' ' + url;
    calls.push({key, options});
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, 'Bearer ' + (options.method === 'GET' && url.endsWith('/access/apps/' + appId) ? policyToken : token));
    assert.ok(!url.includes('@'), 'no address in any URL');
    const route = routes[key];
    if (!route) assert.fail('unexpected request ' + key);
    return route(options);
  };
  return {calls, send};
}

test('selects the workflow identity by fingerprint and reports only fingerprints', async () => {
  const {send} = provider();
  const boundary = new Phase86IdentityRevocation(config, send);
  assert.deepEqual(await boundary.identities(signal()), {workflow:sha(workflow), others:[sha(operator)]});
  assert.deepEqual(await boundary.sessions('workflow', signal()), {[sha(workflow)]:[sha('w-1')]});
  assert.deepEqual(await boundary.sessions('others', signal()), {[sha(operator)]:[sha('o-1')]});
});

test('revoke_user is sent once, for the workflow identity only, and requires result true', async () => {
  const {calls, send} = provider();
  const boundary = new Phase86IdentityRevocation(config, send);
  await boundary.identities(signal());
  assert.equal(await boundary.revokeWorkflow(signal()), true);
  await assert.rejects(boundary.revokeWorkflow(signal()), {message:'phase86-identity-attempt-used'});
  const posts = calls.filter(call => call.options.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].options.body), {email:workflow});
  assert.equal(posts[0].options.headers['Content-Type'], 'application/json');
});

test('an admitted identity without an Access user record has no sessions', async () => {
  const {send} = provider({['GET ' + root + '/access/users?per_page=1000']:() => json([{id:operatorId, email:operator}])});
  const boundary = new Phase86IdentityRevocation(config, send);
  await boundary.identities(signal());
  assert.deepEqual(await boundary.sessions('workflow', signal()), {[sha(workflow)]:[]});
});

test('refuses unapproved or malformed configuration before any request', () => {
  for (const patch of [{approved:false}, {token:'short'}, {token:'bad token\r\n' + 'x'.repeat(30)},
    {workflowFingerprint:'A'.repeat(64)}, {workflowFingerprint:undefined}]) {
    assert.throws(() => new Phase86IdentityRevocation({...config, ...patch}, () => assert.fail('request')),
      {message:'phase86-identity-configuration-rejected'});
  }
});

test('fails closed on policy, user or session shapes it cannot attribute', async () => {
  const cases = [
    {['GET ' + root + '/access/apps/' + appId]:() => json(app([operator]))},
    {['GET ' + root + '/access/apps/' + appId]:() => json(app([operator, 'Workflow@googlemail.com']))},
    {['GET ' + root + '/access/apps/' + appId]:() => json({...app([workflow]), id:'other'})},
  ];
  for (const overrides of cases) {
    const boundary = new Phase86IdentityRevocation(config, provider(overrides).send);
    await assert.rejects(boundary.identities(signal()), {message:'phase86-identity-unavailable'});
    await assert.rejects(boundary.revokeWorkflow(signal()), {message:'phase86-identity-unconfirmed'});
  }
  for (const users of [
    [{id:workflowId, email:workflow}, {id:operatorId, email:workflow}],
    [{id:'not-a-uuid', email:workflow}],
    Array.from({length:1000}, (_, i) => ({id:workflowId, email:'u' + i + '@gmail.com'})),
  ]) {
    const boundary = new Phase86IdentityRevocation(config,
      provider({['GET ' + root + '/access/users?per_page=1000']:() => json(users)}).send);
    await boundary.identities(signal());
    await assert.rejects(boundary.sessions('workflow', signal()), {message:'phase86-identity-unavailable'});
  }
  const boundary = new Phase86IdentityRevocation(config, provider({
    ['GET ' + root + '/access/users/' + workflowId + '/active_sessions']:() => json([{metadata:{apps:{}}}]),
  }).send);
  await boundary.identities(signal());
  await assert.rejects(boundary.sessions('workflow', signal()), {message:'phase86-identity-unavailable'});
  await assert.rejects(boundary.sessions('nobody', signal()), {message:'phase86-identity-unavailable'});
});

test('revoke_user rejects denials, false results and leaked bodies without retry', async () => {
  for (const reply of [
    () => json(false), () => json(null), () => json(true, {errors:[{message:token}]}),
    () => new Response('{}', {status:403, headers:{'Content-Type':'application/json'}}),
    () => Response.redirect('https://example.test/', 302), () => { throw Error(token); },
  ]) {
    let posts = 0;
    const boundary = new Phase86IdentityRevocation(config, provider({
      ['POST ' + root + '/access/organizations/revoke_user']:() => { posts++; return reply(); },
    }).send);
    await boundary.identities(signal());
    const error = await boundary.revokeWorkflow(signal()).catch(e => e);
    assert.equal(error.message, 'phase86-identity-unconfirmed');
    assert.ok(!String(error.stack).includes(token));
    assert.equal(posts, 1);
  }
});

test('cancellation before a call is reported as cancelled', async () => {
  const aborted = new AbortController();
  aborted.abort();
  const boundary = new Phase86IdentityRevocation(config, () => assert.fail('request'));
  await assert.rejects(boundary.identities(aborted.signal), {message:'phase86-identity-cancelled'});
});
