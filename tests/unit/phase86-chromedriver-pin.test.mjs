import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {Phase86ChromeDriverPin, accessConsent} from '../../scripts/phase86-chromedriver-pin.mjs';

const session = 'a'.repeat(32);
const origin = 'http://127.0.0.1:4321';
const authorization = origin + '/cdn-cgi/access/oauth/authorization?fixture=phase86';
const done = origin + '/pmcp-oauth/done';

// A fake WebDriver session: forms are always ready and submit, and reading the URL after the
// PIN fails `failures` times with the given WebDriver error before the callback page is reached.
async function driver(failures, error = 'javascript error', {cookie, resourceUrl = 'https://pmcp-rc.gunesis.net/mcp'} = {}) {
  const commands = [];
  let opened = false;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    const path = request.url.slice(('/session/' + session).length);
    commands.push(request.method + ' ' + path);
    const send = (status, value) => {
      response.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify({value}));
    };
    if (path === '/url' && request.method === 'POST') {
      opened = body.url === 'https://pmcp-rc.gunesis.net/mcp';
      return send(200, null);
    }
    if (path === '/url' && opened) return send(200, resourceUrl);
    if (path === '/cookie/CF_Authorization') {
      return cookie ? send(200, cookie) : send(404, {error:'no such cookie', message:'fixture', stacktrace:''});
    }
    if (path === '/url') {
      if (failures-- > 0) return send(500, {error, message:'fixture', stacktrace:''});
      return send(200, done);
    }
    if (path === '/execute/sync' && body.script.includes('function accessForm')) {
      if (body.args[2] === null) return send(200, 'ready');
      return send(200, 'submitted');
    }
    if (path === '/execute/sync' && body.script.includes('function pinPageOutcome')) return send(200, 'waiting');
    send(404, {error:'unknown command'});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {port:server.address().port, commands, close:() => server.close()};
}

async function signIn(fake, afterwards) {
  const reports = [];
  const pin = new Phase86ChromeDriverPin({
    port:fake.port, session, syntheticOrigin:origin,
    requestPin:async ({requestCode, signal}) => {
      await requestCode('phase86.fixture@gmail.com', signal);
      return '102938';
    },
  });
  try {
    await pin.authorize(authorization, {}, AbortSignal.timeout(20000), label => reports.push(label));
    return {reports, after:await afterwards?.(pin, label => reports.push(label))};
  } catch (error) {
    return {reports, error:error.message};
  } finally {
    fake.close();
  }
}

test('transient WebDriver failures after the PIN are retried and labelled', async () => {
  const {reports, error} = await signIn(await driver(2));
  assert.equal(error, undefined);
  assert.deepEqual(reports.filter(label => label.startsWith('pin-redirect-')),
    ['pin-redirect-driver-javascript-error', 'pin-redirect-command-retried']);
  assert.equal(reports.at(-1), 'callback-browser-redirect-completed');
});

test('persistent WebDriver failures after the PIN stop the sign-in with the error type', async () => {
  const fake = await driver(100, 'no such window');
  const {reports, error} = await signIn(fake);
  assert.equal(error, 'phase86-browser-authorization-failed');
  assert.deepEqual(reports.filter(label => label.startsWith('pin-redirect-')),
    ['pin-redirect-driver-no-such-window', 'pin-redirect-command-retried', 'pin-redirect-command-failed']);
  // One first attempt plus five retries, then no further reads.
  assert.equal(fake.commands.filter(command => command === 'GET /url').length, 6);
});

test('unrecognised WebDriver errors are reported as other', async () => {
  const {reports, error} = await signIn(await driver(1, 'made up'));
  assert.equal(error, undefined);
  assert.ok(reports.includes('pin-redirect-driver-other'));
});

// A minimal DOM for the consent script: the form's buttons are named "action", so, as in a browser,
// the form's own action, method and target properties return those controls, not the form's values.
function consentPage({method = 'get', action = 'https://pmcp-rc.gunesis.net/cdn-cgi/access/oauth/consent'} = {}) {
  const submitted = [];
  class Form {
    get action() { return action; }
    get method() { return method; }
    get target() { return ''; }
    get elements() { return controls; }
    requestSubmit(button) { submitted.push(button.value); }
  }
  const form = new Form();
  const button = (text, value) => ({innerText:text, value, name:'action', disabled:false, form,
    getClientRects:() => [{}], hasAttribute:() => false});
  const controls = [button('Approve', 'approve'), button('Deny', 'deny')];
  for (const name of ['action', 'method', 'target', 'elements']) {
    Object.defineProperty(form, name, {value:{length:controls.length, 0:controls[0], 1:controls[1]}});
  }
  const globals = {
    window:undefined, top:undefined, HTMLFormElement:Form,
    location:new URL('https://pmcp-rc.gunesis.net/cdn-cgi/access/oauth/consent?oauth_session_nonce=fixture'),
    getComputedStyle:() => ({visibility:'visible'}),
    document:{readyState:'complete', body:{innerText:'PMCP wants access. Approve Deny'}, forms:[form],
      querySelectorAll:() => controls, querySelector:() => null},
  };
  const saved = Object.fromEntries(Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  return {
    submitted,
    run(approve) {
      try {
        for (const [name, value] of Object.entries(globals)) {
          Object.defineProperty(globalThis, name, {value:name === 'window' || name === 'top' ? globalThis : value,
            configurable:true, writable:true});
        }
        return accessConsent([['https://pmcp-rc.gunesis.net', '/cdn-cgi/access/oauth/consent']], 'pmcp-rc.gunesis.net', approve);
      } finally {
        for (const [name, descriptor] of Object.entries(saved)) {
          if (descriptor) Object.defineProperty(globalThis, name, descriptor);
          else delete globalThis[name];
        }
      }
    },
  };
}

test('consent check reads the real form values when controls are named action', () => {
  const page = consentPage();
  const ready = page.run(false);
  assert.equal(ready.state, 'ready');
  assert.ok(ready.page.includes('method-get'));
  assert.deepEqual(page.submitted, []);
  assert.equal(page.run(true).state, 'submitted');
  assert.deepEqual(page.submitted, ['approve']);
});

test('consent check still refuses other methods and off-path GET actions behind shadowing controls', () => {
  assert.equal(consentPage({method:'dialog'}).run(false).state, 'method');
  assert.equal(consentPage({action:'https://pmcp-rc.gunesis.net/elsewhere'}).run(false).state, 'method');
  assert.equal(consentPage({action:'https://example.com/cdn-cgi/access/oauth/consent'}).run(false).state, 'action-origin');
});

const appCookie = {name:'CF_Authorization', value:'header.payload.signature', domain:'pmcp-rc.gunesis.net',
  secure:true, httpOnly:true, path:'/'};

test('after a completed sign-in the Access application token is read once from the resource page', async () => {
  const fake = await driver(0, undefined, {cookie:appCookie});
  const {reports, after, error} = await signIn(fake, async (pin, report) => {
    const token = await pin.readAccessToken(AbortSignal.timeout(5000), report);
    await assert.rejects(pin.readAccessToken(AbortSignal.timeout(5000), report), {message:'phase86-browser-assertion-rejected'});
    return token;
  });
  assert.equal(error, undefined);
  assert.deepEqual(after, Buffer.from('header.payload.signature'));
  assert.deepEqual(reports.slice(-2), ['assertion-resource-opened', 'assertion-cookie-read']);
  // The token value itself is never reported.
  assert.ok(!reports.some(label => label.includes('payload')));
});

test('the Access token read fails closed on a redirect, a missing cookie or an unsafe cookie', async () => {
  for (const [options, label] of [
    [{cookie:appCookie, resourceUrl:'https://black-surf-581c.cloudflareaccess.com/cdn-cgi/access/login/pmcp'}, 'assertion-resource-redirected'],
    [{}, 'assertion-cookie-unavailable'],
    [{cookie:{...appCookie, httpOnly:false}}, 'assertion-cookie-unavailable'],
    [{cookie:{...appCookie, domain:'gunesis.net'}}, 'assertion-cookie-unavailable'],
  ]) {
    const {reports, error} = await signIn(await driver(0, undefined, options), (pin, report) =>
      pin.readAccessToken(AbortSignal.timeout(5000), report));
    assert.equal(error, 'phase86-browser-assertion-unavailable');
    assert.equal(reports.at(-1), label);
  }
});

test('the Access token cannot be read before a completed sign-in', async () => {
  const pin = new Phase86ChromeDriverPin({port:4444, session, syntheticOrigin:origin, requestPin:async () => '102938'});
  await assert.rejects(pin.readAccessToken(AbortSignal.timeout(1000)), {message:'phase86-browser-assertion-rejected'});
});
