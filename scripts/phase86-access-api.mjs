import {createHash} from 'node:crypto';
import {stage} from './e2e-oauth2/stage.mjs';

// Shared by e2e-oauth2's preflight and per-identity revocation. The account is
// the configured one; the Access application id is read at run time.
// Nothing here sends a request.
export const account = stage.account;
export const apiRoot = 'https://api.cloudflare.com/client/v4/accounts/' + account;

export const mailboxFingerprint = email => createHash('sha256').update(email).digest('hex');

// Reads one bounded Cloudflare v4 JSON envelope and returns its result.
// Provider bodies can contain sensitive data, so every failure is one fixed error.
export async function cloudflareResult(response, maxBytes) {
  if (!response?.ok || response.redirected !== false ||
      !/^application\/json(?:[ \t]*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      !response.body) {
    void response?.body?.cancel().catch(() => {});
    throw Error('cloudflare-response-rejected');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw Error('cloudflare-response-rejected');
      chunks.push(value);
    }
    const result = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    if (result?.success !== true || !Array.isArray(result.errors) || result.errors.length ||
        result.result === undefined || result.result === null || result.result === false) {
      throw Error('cloudflare-response-rejected');
    }
    return result.result;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// The Allow policy's email includes are PMCP's only membership list: every
// admitted identity reads and writes, and every one must be a Gmail address.
// Callers keep the addresses in memory only; evidence carries fingerprints.
export function policyEmails(app) {
  const [policy] = app?.policies ?? [];
  const includes = policy?.include;
  if (app?.policies?.length !== 1 || policy.decision !== 'allow' || policy.reusable !== true ||
      policy.precedence !== 1 || !Array.isArray(includes) || includes.length < 1 ||
      policy.require?.length !== 0 || policy.exclude?.length !== 0) {
    throw Error('cloudflare-policy-rejected');
  }
  const emails = includes.map(include => {
    const email = include?.email?.email;
    if (Object.keys(include ?? {}).length !== 1 || typeof email !== 'string' ||
        !/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(email)) throw Error('cloudflare-policy-rejected');
    return email;
  });
  if (new Set(emails).size !== emails.length) throw Error('cloudflare-policy-rejected');
  return emails;
}

// The Gmail identity e2e-oauth2 signs in as: the test identity from
// cicd/cloudflare.json, an ordinary admitted identity while a run needs it.
export const workflowMailboxFingerprint = stage.testFingerprint;
