import {createHash} from 'node:crypto';

// Shared by the Phase 86 Cloudflare observation and per-identity revocation.
// Account and application are fixed; nothing here sends a request.
export const account = '2c1e8817191be535196115848daf074b';
export const appId = '39aed661-78a9-4f2f-a85c-52d46b12dfc3';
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

// The approved Gmail identity the Phase 86 workflow signs in as (an ordinary
// admitted identity; record: phase-86-89-oauth-revocation.md, two-principal
// decision). Only this fingerprint is committed.
export const workflowMailboxFingerprint = 'c82d225fa10ef96214f77ee2192777565db2bbfede2fde7bfed8b16056e263ba';
