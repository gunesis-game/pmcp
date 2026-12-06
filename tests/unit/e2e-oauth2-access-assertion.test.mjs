import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {test} from 'node:test';
import {certs, checkAccessAssertion, readAccessCerts} from '../../scripts/e2e-oauth2/access-assertion.mjs';
const audience = 'f'.repeat(64);
import {mailboxFingerprint} from '../../scripts/e2e-oauth2/access-api.mjs';
import {issuer} from '../fixtures/e2e-oauth2/client-wire.mjs';

const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength:2048});
const other = generateKeyPairSync('rsa', {modulusLength:2048});
const jwk = {...publicKey.export({format:'jwk'}), kid:'fixture-kid', alg:'RS256', use:'sig'};
const keys = [jwk];
const email = 'e2e.fixture@gmail.com';
const fingerprint = mailboxFingerprint(email);
const now = 1_800_000_000;
const claims = {iss:issuer, aud:[audience], type:'app', sub:'fixture-subject', email, iat:now - 60, exp:now + 3600};
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function token({header = {alg:'RS256', kid:'fixture-kid', typ:'JWT'}, payload = claims, key = privateKey} = {}) {
  const body = part(header) + '.' + part(payload);
  return Buffer.from(body + '.' + sign('sha256', Buffer.from(body), key).toString('base64url'), 'ascii');
}
const check = (value, options = {}) => checkAccessAssertion(value, keys, {now, expectedAudience:audience, expectedFingerprint:fingerprint, ...options});

test('the audience must be given and certs come from the team domain', () => {
  assert.throws(() => checkAccessAssertion(Buffer.from('a.b.c'), [], {now}), /assertion-audience/);
  assert.equal(certs, 'https://black-surf-581c.cloudflareaccess.com/cdn-cgi/access/certs');
});

test('a signed application token with the workflow identity\'s Gmail email claim passes', () => {
  assert.equal(check(token()), 'gmail-email-claim');
});

test('every Worker rule is enforced with a fixed outcome', () => {
  const cases = [
    [Buffer.from('not-a-token'), 'assertion-malformed'],
    ['string-not-buffer', 'assertion-malformed'],
    [token({header:{alg:'HS256', kid:'fixture-kid'}}), 'assertion-algorithm'],
    [token({header:{alg:'RS256', kid:'unknown'}}), 'assertion-key'],
    [token({key:other.privateKey}), 'assertion-signature'],
    [token({payload:{...claims, iss:'https://other.cloudflareaccess.com'}}), 'assertion-issuer'],
    [token({payload:{...claims, aud:['b'.repeat(64)]}}), 'assertion-audience'],
    [token({payload:{...claims, aud:[audience, audience]}}), 'assertion-audience'],
    [token({payload:{...claims, type:'org'}}), 'assertion-type'],
    [token({payload:{...claims, sub:''}}), 'assertion-subject'],
    [token({payload:{...claims, exp:now - 1}}), 'assertion-expiry'],
    [token({payload:{...claims, iat:now + 60}}), 'assertion-expiry'],
    [token({payload:{...claims, email:undefined}}), 'assertion-email-missing'],
    [token({payload:{...claims, email:'someone@example.com'}}), 'assertion-email-not-gmail'],
    [token({payload:{...claims, email:'someone.else@gmail.com'}}), 'assertion-email-identity'],
  ];
  for (const [value, message] of cases) assert.throws(() => check(value), {message}, message);
  // A tampered payload under the original signature is rejected.
  const [h, , s] = token().toString().split('.');
  const forged = Buffer.from(h + '.' + part({...claims, email:'someone.else@gmail.com'}) + '.' + s);
  assert.throws(() => check(forged), {message:'assertion-signature'});
});

test('certs are read once, bounded, with fixed failures', async () => {
  const response = (body, type = 'application/json', status = 200) => new Response(body, {status,
    headers:{'Content-Type':type}});
  const send = body => async (url, options) => {
    assert.equal(url, certs);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    return body;
  };
  assert.deepEqual(await readAccessCerts(send(response(JSON.stringify({keys})))), keys);
  for (const bad of [response('{}'), response(JSON.stringify({keys}), 'text/html'), response('x'.repeat(70000)),
    response(JSON.stringify({keys}), 'application/json', 500)]) {
    await assert.rejects(readAccessCerts(send(bad)), {message:'assertion-certs-unavailable'});
  }
});
