// One-run local callback. No registration, token exchange or operator sign-in.
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {issuer, redirect} from './phase86-client-wire.mjs';

const callback = new URL(redirect);
const cleanPath = '/pmcp-oauth/done';
const safeCode = /^[A-Za-z0-9._~+\/:-]{1,8192}={0,2}$/;

export async function listenForPhase86Code(state, {port = Number(callback.port), signal, timeout = 180000} = {}) {
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(state) ||
      ![0, Number(callback.port)].includes(port) || !Number.isInteger(timeout) || timeout < 1 || timeout > 180000 ||
      signal?.aborted) throw Error('callback-preflight');

  const expected = Buffer.from(state);
  let pending, delivered, finished = false, waiting = false, timer, host;
  let release;
  const result = new Promise(resolve => { release = resolve; });

  function finish(code) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    expected.fill(0);
    if (pending && pending !== code) pending.fill(0);
    pending = undefined;
    delivered = code;
    release();
    server.close();
    server.closeIdleConnections();
  }
  function stop() {
    finish(undefined);
    delivered?.fill(0);
    delivered = undefined;
    server.closeAllConnections();
  }

  function receive(request, response) {
    response.setHeader('Cache-Control','no-store');
    response.setHeader('Referrer-Policy','no-referrer');
    response.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    response.setHeader('Connection','close');
    if (request.method !== 'GET' || request.headers.host !== host || !request.url?.startsWith('/') ||
        request.url.startsWith('//') || request.url.length > 16384) {
      response.writeHead(400).end();
      return;
    }
    let target;
    try {target = new URL(request.url, 'http://' + host);} catch {response.writeHead(400).end();return;}
    if (target.host !== host) {response.writeHead(400).end();return;}

    if (request.url.startsWith(callback.pathname + '?') && !target.hash) {
      const parameters = target.searchParams;
      const supplied = Buffer.from(parameters.get('state') ?? '');
      const code = parameters.get('code');
      const returnedIssuer = parameters.getAll('iss');
      const valid = supplied.length === expected.length && timingSafeEqual(supplied, expected) &&
        parameters.getAll('state').length === 1 && parameters.getAll('code').length === 1 &&
        returnedIssuer.length <= 1 && (returnedIssuer.length === 0 || returnedIssuer[0] === issuer) &&
        [...parameters].length === 2 + returnedIssuer.length && typeof code === 'string' && safeCode.test(code);
      supplied.fill(0);
      if (valid && !pending && !finished) {
        pending = Buffer.from(code);
        response.writeHead(303, {Location:cleanPath}).end();
      } else {
        response.writeHead(303, {Location:'/pmcp-oauth/rejected'}).end();
      }
      return;
    }

    if (request.url === cleanPath && pending && !finished) {
      const code = pending;
      response.writeHead(200, {'Content-Type':'text/plain; charset=utf-8'});
      response.end('PMCP callback received. You can close this tab.', () => finish(code));
      return;
    }
    if (request.url === '/pmcp-oauth/rejected') {
      response.writeHead(400, {'Content-Type':'text/plain; charset=utf-8'}).end('PMCP callback rejected.');
      return;
    }
    response.writeHead(404).end();
  }

  const server = createServer({maxHeaderSize:16384, requestTimeout:5000, headersTimeout:5000}, receive);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch {
    expected.fill(0);
    throw Error('callback-listen');
  }
  server.on('error',stop);
  host = '127.0.0.1:' + server.address().port;
  timer = setTimeout(stop, timeout);
  signal?.addEventListener('abort',stop,{once:true});
  if (signal?.aborted) stop();

  return {
    origin:'http://' + host,
    async takeCode() {
      if (waiting) throw Error('callback-consumer-budget');
      waiting = true;
      await result;
      const code = delivered;
      delivered = undefined;
      if (!code) throw Error('callback-unavailable');
      return code;
    },
    close:stop
  };
}
