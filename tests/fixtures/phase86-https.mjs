// Explicit transport for the local Phase 86 client. No entry point or credential loading.
import {request as httpsRequest} from 'node:https';

import {oauth, resource} from './phase86-client-wire.mjs';

const destinations = new Set([oauth + 'registration', oauth + 'token', resource]);
const headerNames = new Set(['Content-Type', 'Accept', 'Authorization', 'MCP-Protocol-Version']);
// Headers only an MCP request to the resource carries.
const resourceOnly = ['Authorization', 'MCP-Protocol-Version'];
const maxBodyBytes = 32 * 1024;
const maxResourceBytes = 1024 * 1024;

export function phase86Https(request = httpsRequest) {
  return async function send({url, method, redirect, credentials, headers, body, signal}) {
    if (!destinations.has(url) || method !== 'POST' || redirect !== 'error' || credentials !== 'omit' ||
        typeof body !== 'string' || Buffer.byteLength(body) > maxBodyBytes || !headers ||
        Object.keys(headers).some(name => !headerNames.has(name)) ||
        Object.hasOwn(headers, 'Authorization') !== (url === resource) ||
        (url !== resource && resourceOnly.some(name => Object.hasOwn(headers, name)))) {
      throw Error('phase86-request-preflight');
    }
    const deadline = AbortSignal.timeout(30000);
    const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
    if (bounded.aborted) throw Error('phase86-request-cancelled');

    return new Promise((resolve, reject) => {
      const fail = () => reject(Error('phase86-response-unavailable'));
      let outgoing;
      try {
        outgoing = request(url, {
          method, agent:false, rejectUnauthorized:true, signal:bounded, maxHeaderSize:16384,
          headers: {...headers, 'Content-Length':String(Buffer.byteLength(body))}
        }, response => {
          response.once('error',fail);
          response.once('aborted',fail);
          const status = response.statusCode;
          if (!Number.isInteger(status) || status < 200 || status > 599 || (status >= 300 && status < 400)) {
            response.destroy();
            fail();
            return;
          }
          let size = 0;
          const chunks = [];
          response.on('data', chunk => {
            size += chunk.length;
            if (size > (url === resource ? maxResourceBytes : maxBodyBytes)) {
              response.destroy();
              fail();
            } else {
              chunks.push(chunk);
            }
          });
          response.once('end', () => {
            if (!response.complete || bounded.aborted) { fail(); return; }
            try {
              const text = Buffer.concat(chunks).toString('utf8');
              if (url === resource) {
                resolve({status, redirected:false, body:text,
                  challenge:response.headers['www-authenticate'], cacheControl:response.headers['cache-control'],
                  contentType:response.headers['content-type']});
              } else if (/^application\/json(?:[ \t]*;|$)/i.test(response.headers['content-type'] ?? '')) {
                resolve({status, redirected:false, body:JSON.parse(text)});
              } else {
                fail();
              }
            } catch { fail(); }
          });
        });
        outgoing.once('error',fail);
        outgoing.end(body);
      } catch {
        outgoing?.destroy();
        fail();
      }
    });
  };
}
