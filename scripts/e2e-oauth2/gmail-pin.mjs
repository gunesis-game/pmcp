import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {GmailImap} from './gmail-imap.mjs';
import {normalizeGmailCredentials} from './gmail-credentials.mjs';

const sender = 'noreply@notify.cloudflare.com';
const maxMessages = 16;

function readEntity(raw) {
  const separator = raw.indexOf('\r\n\r\n');
  if (separator < 0) throw Error('e2e-oauth2-mailbox-message-rejected');
  const headers = new Map();
  const fields = raw.slice(0, separator).replace(/\r\n[ \t]+/g, ' ').split('\r\n');
  for (const field of fields) {
    const match = /^([!-9;-~]+):[ \t]*(.*)$/.exec(field);
    if (!match) throw Error('e2e-oauth2-mailbox-message-rejected');
    const name = match[1].toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), match[2].trim()]);
  }
  const single = name => {
    const values = headers.get(name);
    if (values?.length > 1) throw Error('e2e-oauth2-mailbox-message-rejected');
    return values?.[0] ?? '';
  };
  return {headers, single, body: raw.slice(separator + 4)};
}

function address(value) {
  const match = /^(?:[^<>,]*<([^<>]+)>|([^\s<>,]+))$/.exec(value);
  return (match?.[1] ?? match?.[2])?.toLowerCase();
}

function authenticatedSender(headers) {
  const results = (headers.get('authentication-results') ?? [])
    .filter(value => /^mx\.google\.com\s*;/i.test(value));
  return results.length === 1 && results[0].split(';').some(clause =>
    /^\s*dmarc=pass\b.*\bheader\.from=notify\.cloudflare\.com(?:\s|$)/i.test(clause));
}

function decode(body, encoding) {
  if (/^(?:7bit|8bit)?$/i.test(encoding)) return body;
  if (/^quoted-printable$/i.test(encoding)) {
    return body.replace(/=\r\n/g, '').replace(/=([a-f0-9]{2})/gi,
      (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  }
  if (/^base64$/i.test(encoding)) {
    const compact = body.replace(/\s/g, '');
    if (/^[a-z0-9+/]*={0,2}$/i.test(compact) && compact.length % 4 === 0) {
      return Buffer.from(compact, 'base64').toString('latin1');
    }
  }
  throw Error('e2e-oauth2-mailbox-encoding-rejected');
}

function plainParts(entity, depth = 0) {
  const type = entity.single('content-type') || 'text/plain';
  if (/^text\/plain(?:\s*;|$)/i.test(type) &&
      !/^attachment\b/i.test(entity.single('content-disposition'))) {
    return [decode(entity.body, entity.single('content-transfer-encoding'))];
  }
  if (depth >= 3 || !/^multipart\/(?:alternative|mixed)(?:\s*;|$)/i.test(type)) return [];
  const match = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]{1,70})"|([^;\s]{1,70}))/i.exec(type);
  if (!match) throw Error('e2e-oauth2-mailbox-message-rejected');
  const separator = '--' + (match[1] ?? match[2]);
  const parts = [];
  let part;
  for (const line of entity.body.split('\r\n')) {
    const boundary = line.trimEnd();
    if (boundary === separator || boundary === separator + '--') {
      if (part) parts.push(...plainParts(readEntity(part.join('\r\n')), depth + 1));
      if (boundary === separator + '--') return parts;
      part = [];
    } else if (part) {
      part.push(line);
    }
  }
  throw Error('e2e-oauth2-mailbox-message-rejected');
}

function pinFor(message, mailbox, subject, requestedAt, correlation) {
  const entity = readEntity(message);
  if (address(entity.single('from')) !== sender || address(entity.single('to')) !== mailbox ||
      entity.single('delivered-to').toLowerCase() !== mailbox || entity.single('subject') !== subject ||
      !authenticatedSender(entity.headers)) return undefined;
  const sent = Date.parse(entity.single('date'));
  if (!Number.isFinite(sent) || sent < requestedAt || sent > Date.now() + 5000) return undefined;

  const parts = plainParts(entity);
  const pins = new Set(parts.flatMap(part =>
    [...part.matchAll(/^[ \t]*([0-9]{6})[ \t]*$/gm)].map(match => match[1])));
  if (pins.size !== 1) throw Error('e2e-oauth2-mailbox-pin-ambiguous');
  const pin = pins.values().next().value;
  if (correlation) {
    const links = new Set();
    for (const part of parts) {
      for (const [candidate] of part.matchAll(/https:\/\/[^\s<>"']+/g)) {
        let link;
        try { link = new URL(candidate); } catch { continue; }
        if (link.origin === correlation.origin && link.pathname === '/cdn-cgi/access/callback' &&
            !link.username && !link.password && !link.hash &&
            link.searchParams.getAll('nonce').length === 1 && link.searchParams.get('nonce') === correlation.nonce &&
            link.searchParams.getAll('code').length === 1 && link.searchParams.get('code') === pin) {
          links.add(link.href);
        }
      }
    }
    if (links.size !== 1) return undefined;
  }
  return pin;
}

async function requestWithinDeadline(requestCode, mailbox, signal) {
  signal.throwIfAborted();
  let abort;
  try {
    return await Promise.race([
      new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
      }),
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return requestCode(mailbox, signal);
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// Browser composition must make exactly one request and honor the supplied signal.
export class GmailPin {
  async request({mailbox, appPassword, mailboxFingerprint, subject, requestCode, signal, correlateOrigin},
    {openSocket, pollMs = 2000, timeoutMs = 90_000} = {}) {
    const credentials = normalizeGmailCredentials(mailbox, appPassword);
    if (createHash('sha256').update(credentials.mailbox).digest('hex') !== mailboxFingerprint ||
        typeof subject !== 'string' || !/^Cloudflare Access login code for [\x21-\x7e][\x20-\x7e]{0,199}$/.test(subject) ||
        typeof requestCode !== 'function' || !(signal instanceof AbortSignal) ||
        !Number.isInteger(pollMs) || pollMs < 1 || pollMs > 5000 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 90_000) {
      throw Error('e2e-oauth2-mailbox-configuration-rejected');
    }

    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    let imap;
    try {
      deadline.throwIfAborted();
      imap = new GmailImap(deadline, openSocket);
      const watermark = await imap.examine(credentials.mailbox, credentials.appPassword);
      const requestedAt = Math.floor(Date.now() / 1000) * 1000;
      const nonce = await requestWithinDeadline(requestCode, mailbox, deadline);
      if (correlateOrigin !== undefined &&
          (typeof nonce !== 'string' || !/^[!-~]{8,4096}$/.test(nonce))) {
        throw Error('e2e-oauth2-mailbox-request-nonce-unavailable');
      }
      const correlation = correlateOrigin === undefined ? undefined : {origin:correlateOrigin, nonce};
      const inspected = new Set();
      while (!deadline.aborted) {
        const uids = await imap.search(watermark);
        const pins = [];
        if (uids.length > maxMessages || new Set(uids).size !== uids.length) {
          throw Error('e2e-oauth2-mailbox-search-rejected');
        }
        for (const uid of uids) {
          if (inspected.has(uid)) continue;
          if (inspected.size >= maxMessages) throw Error('e2e-oauth2-mailbox-search-rejected');
          inspected.add(uid);
          const pin = pinFor(await imap.fetchMessage(uid), mailbox, subject, requestedAt, correlation);
          if (pin) pins.push(pin);
        }
        deadline.throwIfAborted();
        if (pins.length > 1) throw Error('e2e-oauth2-mailbox-pin-ambiguous');
        if (pins.length === 1) return pins[0];
        await delay(pollMs, undefined, {signal: deadline});
      }
    } catch {
      // Third-party errors can echo commands or message contents.
      if (!deadline.aborted) throw Error('e2e-oauth2-mailbox-authentication-failed');
    } finally {
      imap?.close();
    }
    throw Error('e2e-oauth2-mailbox-deadline-exceeded');
  }
}
