import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {SignInBrowser} from '../../scripts/e2e-oauth2/browser.mjs';

const env = {RUNNER_OS:'Windows', CHROMEWEBDRIVER:'C:\\SeleniumWebDrivers\\ChromeDriver'};
const session = 'a'.repeat(32);

function harness({ready = [true], created = {sessionId:session}, deleteFails = false, exits = true} = {}) {
  const calls = [];
  const child = Object.assign(new EventEmitter(), {exitCode:null, signalCode:null,
    kill() { calls.push('kill'); if (exits) queueMicrotask(() => { this.exitCode = 1; this.emit('exit'); }); return true; }});
  let polls = 0;
  const io = {
    spawn:(file, args) => { calls.push(['spawn', file, args]); return child; },
    freePort:async () => 41234,
    makeProfile:async () => { calls.push('profile'); return 'C:\\Temp\\pmcp-e2e-oauth2-x'; },
    removeProfile:async path => { calls.push(['remove', path]); },
    pause:async () => {},
    command:async (port, method, path, body) => {
      assert.equal(port, 41234);
      calls.push([method, path]);
      if (path === '/status') return {ready:ready[Math.min(polls++, ready.length - 1)]};
      if (method === 'POST' && path === '/session') {
        const options = body.capabilities.alwaysMatch['goog:chromeOptions'];
        assert.ok(options.args.includes('--headless=new'));
        assert.ok(options.args.includes('--user-data-dir=C:\\Temp\\pmcp-e2e-oauth2-x'));
        return created;
      }
      if (method === 'DELETE') { if (deleteFails) throw Error('x'); return null; }
      assert.fail(method + ' ' + path);
    },
  };
  return {calls, io};
}

test('starts the preinstalled ChromeDriver on loopback with a fresh profile and destroys all of it', async () => {
  const {calls, io} = harness({ready:[false, true]});
  const browser = new SignInBrowser({env, ...io});
  assert.deepEqual(await browser.start(new AbortController().signal), {port:41234, session});
  assert.deepEqual(calls[1], ['spawn', 'C:\\SeleniumWebDrivers\\ChromeDriver\\chromedriver.exe',
    ['--port=41234', '--allowed-ips=127.0.0.1']]);
  await assert.rejects(browser.start(new AbortController().signal), {message:'e2e-oauth2-browser-start-rejected'});
  assert.equal(await browser.destroy(), true);
  assert.equal(await browser.destroy(), true);
  assert.deepEqual(calls.slice(-3), [['DELETE', '/session/' + session], 'kill', ['remove', 'C:\\Temp\\pmcp-e2e-oauth2-x']]);
  assert.equal(calls.filter(call => call === 'kill').length, 1);
});

test('a malformed session fails start; cleanup still reports the driver and profile', async () => {
  const {calls, io} = harness({created:{sessionId:'../x'}});
  const browser = new SignInBrowser({env, ...io});
  await assert.rejects(browser.start(new AbortController().signal), {message:'e2e-oauth2-browser-start-failed'});
  assert.equal(await browser.destroy(), true);
  assert.ok(!calls.some(call => call[0] === 'DELETE'));
});

test('cleanup is false when the session, process or profile survives', async () => {
  for (const options of [{deleteFails:true}, {exits:false}]) {
    const {io} = harness(options);
    const browser = new SignInBrowser({env, ...io, exitWait:50});
    await browser.start(new AbortController().signal);
    assert.equal(await browser.destroy(), false);
  }
  const {io} = harness();
  const browser = new SignInBrowser({env, ...io, removeProfile:async () => { throw Error('busy'); }});
  await browser.start(new AbortController().signal);
  assert.equal(await browser.destroy(), false);
  assert.equal(await new SignInBrowser({env, ...harness().io}).destroy(), true);
});

test('refuses a non-Windows runner or an unexpected driver directory', () => {
  for (const patch of [{RUNNER_OS:'Linux'}, {CHROMEWEBDRIVER:undefined}, {CHROMEWEBDRIVER:'relative\\dir'},
    {CHROMEWEBDRIVER:'C:\\a"b'}]) {
    assert.throws(() => new SignInBrowser({env:{...env, ...patch}}), {message:'e2e-oauth2-browser-configuration-rejected'});
  }
});
