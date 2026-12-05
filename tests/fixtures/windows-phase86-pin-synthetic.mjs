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
let unsafe = false;

function form(response, action, field) {
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  response.end('<!doctype html><form method="post" action="' + action + '">' +
    field + '<button type="submit">Continue</button></form>');
}

async function handle(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'GET' && request.url === authorization) {
    response.writeHead(303, {Location:signIn}).end();
  } else if (request.method === 'GET' && request.url === signIn) {
    form(response, unsafe ? 'http://127.0.0.1:1/' : signIn, '<input type="email" name="email" required>');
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
    form(response, verify, '<input name="pin" autocomplete="one-time-code" required>');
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
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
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
  unsafe = true;
  const rejected = new Phase86ChromeDriverPin(options);
  await assert.rejects(rejected.authorize(origin + authorization, {}, controller),
    {message:'phase86-browser-authorization-failed'});
  assert.equal(sent, 1);
  assert.equal(verified, 1);
  assert.equal(clean, 1);
  console.log('SYNTHETIC PASS: ChromeDriver email PIN and unsafe form isolation');
} catch {
  console.error('SYNTHETIC FAIL: ChromeDriver email PIN');
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
