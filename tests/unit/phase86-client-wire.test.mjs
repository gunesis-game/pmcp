import {test} from 'node:test';
import assert from 'node:assert/strict';
import {phase86Client} from '../fixtures/phase86-client-wire.mjs';

const redirect = 'http://127.0.0.1:53635/pmcp-oauth/callback';
const resource = 'https://pmcp.gunesis.net/mcp';
const issuer = 'https://black-surf-581c.cloudflareaccess.com';
const publicRegistration = {client_id:'dummy-client', redirect_uris:[redirect], token_endpoint_auth_method:'none',
  grant_types:['authorization_code','refresh_token'], response_types:['code']};
const reply = (status, body) => ({status, body, redirected:false});
const verifier = 'a'.repeat(43);

test('Phase 86 sends exact public-client wire requests and does not repeat issuance or refresh', async () => {
  const requests = [];
  const results = [
    reply(201, publicRegistration),
    reply(200, {access_token:'dummy-access', refresh_token:'dummy-refresh', expires_in:900, token_type:'Bearer'}),
    {status:503, redirected:false, body:'Request unavailable.', cacheControl:'no-store'},
    reply(400, {error:'invalid_grant'})
  ];
  const client = phase86Client(async request => {requests.push(request); return results.shift();});
  assert.equal(await client.register(), 'dummy-client');
  await assert.rejects(client.register(), /registration-budget/);
  const url = new URL(client.authorizationUrl(verifier, verifier));
  assert.equal(url.origin + url.pathname, issuer + '/cdn-cgi/access/oauth/authorization');
  assert.deepEqual(Object.fromEntries(url.searchParams), {client_id:'dummy-client', redirect_uri:redirect, resource,
    response_type:'code', response_mode:'query', state:verifier, code_challenge:verifier, code_challenge_method:'S256'});
  assert.throws(() => client.authorizationUrl(verifier, verifier), /authorization-preflight/);
  const issued = await client.exchange('dummy-code', verifier);
  await assert.rejects(client.exchange('dummy-code', verifier), /exchange-budget/);
  assert.equal(await client.probe(issued.access), 'worker-admitted');
  assert.equal(await client.refresh(issued.refresh), 'invalid_grant');
  await assert.rejects(client.refresh(issued.refresh), /refresh-budget/);
  assert.deepEqual(JSON.parse(requests[0].body), {redirect_uris:[redirect], token_endpoint_auth_method:'none',
    grant_types:['authorization_code','refresh_token'], response_types:['code']});
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[1].body)), {
    client_id:'dummy-client', resource, grant_type:'authorization_code', redirect_uri:redirect, code:'dummy-code',
    code_verifier:verifier
  });
  assert.equal(requests[2].url, resource);
  assert.equal(requests[2].headers.Authorization, 'Bearer dummy-access');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[3].body)), {
    client_id:'dummy-client', resource, grant_type:'refresh_token', refresh_token:'dummy-refresh'
  });
  assert.deepEqual(requests.map(x=>x.url), [issuer+'/cdn-cgi/access/oauth/registration',
    issuer+'/cdn-cgi/access/oauth/token', resource, issuer+'/cdn-cgi/access/oauth/token']);
  for (const request of requests) {
    assert.equal(request.method,'POST');
    assert.equal(request.credentials,'omit');
    assert.equal(request.redirect,'error');
    assert.equal(Object.hasOwn(request.headers,'Cookie'),false);
  }
  assert.equal(requests.filter(x=>Object.hasOwn(x.headers,'Authorization')).length,1);
});

test('Phase 86 rejects incompatible registration without opening the authorization step', async () => {
  for (const change of [
    {token_endpoint_auth_method:'client_secret_basic'}, {redirect_uris:[resource]},
    {grant_types:['authorization_code']}, {client_secret:'dummy-secret'},
    {registration_access_token:'dummy-registration-token'}
  ]) {
    const client = phase86Client(async ()=>reply(201,{...publicRegistration,...change}));
    await assert.rejects(client.register(), /registration-uncertain/);
    assert.throws(()=>client.authorizationUrl(verifier,verifier), /authorization-preflight/);
    await assert.rejects(client.register(), /registration-budget/);
  }
});
