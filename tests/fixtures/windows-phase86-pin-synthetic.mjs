// Invoked within the existing PowerShell-owned synthetic ChromeDriver session.
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {Phase86ChromeDriverPin} from '../../scripts/phase86-chromedriver-pin.mjs';

const mailbox = 'phase86.fixture@gmail.com';
const code = '102938';
const signIn = '/cdn-cgi/access/login/pmcp-fixture';
const verify = '/cdn-cgi/access/verify-code/pmcp-fixture';
const authorization = '/cdn-cgi/access/oauth/authorization?fixture=phase86';
let sent = 0;
let verified = 0;
let clean = 0;
let unsafeStage;
let offOriginRequests = 0;
const offOrigin = createServer((_request, response) => {
  offOriginRequests += 1;
  response.writeHead(400).end();
});

function form(response, action, field) {
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  response.end('<!doctype html><form method="post" action="' + action + '">' +
    field + '<button type="submit">Continue</button></form>');
}

async function handle(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  const blocked = 'http://127.0.0.1:' + offOrigin.address().port + '/capture';
  if (request.method === 'GET' && request.url === authorization) {
    response.writeHead(303, {Location:signIn}).end();
  } else if (request.method === 'GET' && request.url === signIn) {
    form(response, unsafeStage === 'email' ? blocked : signIn, '<input type="email" name="email" required>');
  } else if (request.method === 'POST' && [signIn, verify].includes(request.url)) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const parameters = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    if (request.url === signIn && parameters.get('email') === mailbox) {
      sent += 1;
      response.writeHead(303, {Location:verify}).end();
    } else if (request.url === verify && parameters.get('pin') === code) {
      verified += 1;
      response.writeHead(303, {Location:'/pmcp-oauth/callback?code=synthetic'}).end();
    } else {
      response.writeHead(400).end();
    }
  } else if (request.method === 'GET' && request.url === verify) {
    form(response, unsafeStage === 'pin' ? blocked : verify, '<input name="pin" autocomplete="one-time-code" required>');
  } else if (request.method === 'GET' && request.url === '/pmcp-oauth/callback?code=synthetic') {
    response.writeHead(303, {Location:'/pmcp-oauth/done'}).end();
  } else if (request.method === 'GET' && request.url === '/pmcp-oauth/done') {
    clean += 1;
    response.writeHead(200).end('Synthetic callback complete.');
  } else {
    response.writeHead(404).end();
  }
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => response.destroy());
});
function listen(listener) {
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
}
try {
  await Promise.all([listen(server), listen(offOrigin)]);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const options = {
    port: Number(process.argv[2]), session: process.argv[3], syntheticOrigin: origin,
    requestPin: async ({requestCode, signal}) => {
      await requestCode(mailbox, signal);
      return code;
    },
  };
  const controller = AbortSignal.timeout(30000);
  const good = new Phase86ChromeDriverPin(options);
  await good.authorize(origin + authorization, {}, controller);
  assert.equal(sent, 1);
  assert.equal(verified, 1);
  assert.equal(clean, 1);
  await assert.rejects(good.authorize(origin + authorization, {}, controller),
    {message:'phase86-browser-authorization-rejected'});
  for (const stage of ['email', 'pin']) {
    unsafeStage = stage;
    const rejected = new Phase86ChromeDriverPin(options);
    await assert.rejects(rejected.authorize(origin + authorization, {}, controller),
      {message:'phase86-browser-authorization-failed'});
    assert.equal(sent, stage === 'email' ? 1 : 2);
    assert.equal(verified, 1);
    assert.equal(clean, 1);
    assert.equal(offOriginRequests, 0);
  }
  console.log('SYNTHETIC PASS: ChromeDriver email PIN and unsafe form isolation');
} catch {
  console.error('SYNTHETIC FAIL: ChromeDriver email PIN');
  process.exitCode = 1;
} finally {
  for (const listener of [server, offOrigin]) {
    listener.close();
    listener.closeAllConnections();
  }
}
