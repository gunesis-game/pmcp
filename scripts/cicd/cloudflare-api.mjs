import {readFileSync} from 'node:fs';

// Minimal Cloudflare API client for the #24 workflows. Errors name the method,
// path, HTTP status and Cloudflare's error codes and messages, never the token.
export const apiBase = 'https://api.cloudflare.com/client/v4';
const tokenPattern = /^[A-Za-z0-9_-]{20,512}$/;
const maxBytes = 4 * 1024 * 1024;

export function loadConfig(path = new URL('../../cicd/cloudflare.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function requireToken(name) {
  const token = process.env[name];
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw Error(`${name} is missing or malformed`);
  return token;
}

export class CloudflareApiError extends Error {
  constructor(method, path, status, errors) {
    const detail = (errors ?? []).map(e => `${e.code}: ${e.message}`).join('; ').slice(0, 500);
    super(`${method} ${path} returned HTTP ${status}${detail ? ` (${detail})` : ''}`);
    this.status = status;
    this.codes = (errors ?? []).map(e => e.code);
  }
}

export function cloudflare(token, send = fetch) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw Error('Cloudflare token is missing or malformed');
  async function request(method, path, {query, body} = {}) {
    const url = new URL(apiBase + path);
    // FormData (a Worker upload) sets its own multipart Content-Type; anything else is JSON.
    const form = body instanceof FormData;
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
    const response = await send(url, {
      method, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000),
      headers: {Authorization: 'Bearer ' + token, Accept: 'application/json',
        ...(body === undefined || form ? {} : {'Content-Type': 'application/json'})},
      ...(body === undefined ? {} : {body: form ? body : JSON.stringify(body)}),
    });
    const text = await response.text();
    if (text.length > maxBytes) throw new CloudflareApiError(method, path, response.status, [{code: 0, message: 'response too large'}]);
    let envelope;
    try { envelope = text ? JSON.parse(text) : {}; } catch { envelope = {}; }
    if (!response.ok || envelope.success === false) {
      throw new CloudflareApiError(method, path, response.status, envelope.errors);
    }
    return envelope;
  }
  return {
    request,
    async get(path, query) { return (await request('GET', path, {query})).result; },
    async list(path, query = {}) {
      const items = [];
      for (let page = 1; page <= 100; page++) {
        const envelope = await request('GET', path, {query: {...query, page, per_page: 50}});
        const result = envelope.result ?? [];
        items.push(...result);
        const info = envelope.result_info;
        if (!info || result.length === 0 || page >= (info.total_pages ?? page)) break;
      }
      return items;
    },
    async post(path, body) { return (await request('POST', path, {body})).result; },
    async put(path, body) { return (await request('PUT', path, {body})).result; },
    async del(path) { return (await request('DELETE', path)).result; },
  };
}
