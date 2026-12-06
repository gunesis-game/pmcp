import {createPublicKey, verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mailboxFingerprint, workflowMailboxFingerprint} from './phase86-access-api.mjs';
import {issuer} from '../tests/fixtures/phase86-client-wire.mjs';

// Stage 3 (#5): confirm the Access application token the workflow identity's
// sign-in produced carries the Gmail email claim the Worker requires
// (src/security/CloudflareAssertionVerifier.ts). Activation stays gated, so the
// Worker answers before it verifies an assertion; the check therefore runs here,
// on the token the browser holds, with the Worker's own rules. The token stays in
// memory, is never logged, and only a fixed outcome leaves this module.
export const certs = issuer + '/cdn-cgi/access/certs';
// The Worker's configured Access audience (wrangler.json), the only one it accepts.
export const audience = JSON.parse(readFileSync(new URL('../wrangler.json', import.meta.url), 'utf8'))
  .vars.PMCP_ACCESS_AUDIENCE;
const gmail = /^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/;
const segment = /^[A-Za-z0-9_-]+$/;
const maxCertsBytes = 65536;
const maxTokenBytes = 8192;

const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export async function readAccessCerts(send = fetch, signal = AbortSignal.timeout(15000)) {
  try {
    const response = await send(certs, {method:'GET', redirect:'error', credentials:'omit', signal,
      headers:{Accept:'application/json'}});
    if (!response?.ok || response.redirected !== false || !response.body ||
        !/^application\/json(?:[ \t]*;|$)/i.test(response.headers.get('content-type') ?? '')) throw Error();
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxCertsBytes) {
        await reader.cancel().catch(() => {});
        throw Error();
      }
      chunks.push(value);
    }
    const keys = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.keys;
    if (!Array.isArray(keys)) throw Error();
    return keys;
  } catch {
    throw Error('assertion-certs-unavailable');
  }
}

// Returns 'gmail-email-claim' or throws one of the fixed assertion-* codes.
export function checkAccessAssertion(token, keys, {now = Date.now() / 1000,
  expectedAudience = audience, expectedFingerprint = workflowMailboxFingerprint} = {}) {
  const text = Buffer.isBuffer(token) ? token.toString('ascii') : '';
  const parts = text.split('.');
  if (text.length === 0 || text.length > maxTokenBytes || parts.length !== 3 || !parts.every(part => segment.test(part))) {
    throw Error('assertion-malformed');
  }
  let header, payload;
  try {
    header = decode(parts[0]);
    payload = decode(parts[1]);
  } catch {
    throw Error('assertion-malformed');
  }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string') throw Error('assertion-algorithm');
  const matching = Array.isArray(keys) ? keys.filter(key => key?.kid === header.kid && key.kty === 'RSA') : [];
  if (matching.length !== 1) throw Error('assertion-key');
  let valid = false;
  try {
    const key = createPublicKey({key:{kty:'RSA', n:matching[0].n, e:matching[0].e}, format:'jwk'});
    valid = verify('sha256', Buffer.from(parts[0] + '.' + parts[1], 'ascii'), key, Buffer.from(parts[2], 'base64url'));
  } catch {}
  if (!valid) throw Error('assertion-signature');
  const {iss, aud, type, sub, email, exp, iat} = payload ?? {};
  if (iss !== issuer) throw Error('assertion-issuer');
  if (!Array.isArray(aud) || aud.length !== 1 || aud[0] !== expectedAudience) throw Error('assertion-audience');
  if (type !== 'app') throw Error('assertion-type');
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 128) throw Error('assertion-subject');
  if (!Number.isSafeInteger(exp) || !Number.isSafeInteger(iat) || iat > now || exp <= iat || exp <= now) {
    throw Error('assertion-expiry');
  }
  if (typeof email !== 'string') throw Error('assertion-email-missing');
  if (email.length > 254 || !gmail.test(email.toLowerCase())) throw Error('assertion-email-not-gmail');
  if (mailboxFingerprint(email) !== expectedFingerprint) throw Error('assertion-email-identity');
  return 'gmail-email-claim';
}
