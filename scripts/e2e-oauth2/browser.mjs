import {spawn as spawnProcess} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, win32} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

// Owns the one ChromeDriver process and Chrome session the e2e-oauth2 sign-in
// uses on the GitHub-hosted Windows runner: the preinstalled ChromeDriver
// (CHROMEWEBDRIVER) and Chrome, a fresh throwaway profile, loopback only.
// Nothing here reads a credential; the sign-in boundary drives the session.
const maxResponse = 32 * 1024;

function driver(port, method, path, body, signal) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const failed = () => reject(Error('e2e-oauth2-browser-driver-failed'));
    const outbound = httpRequest({
      host:'127.0.0.1', port, path, method, agent:false, signal:AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers:payload === undefined ? {} : {'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(payload)},
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('error', failed);
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxResponse) { response.destroy(); failed(); } else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (response.statusCode !== 200 || !Object.hasOwn(result, 'value')) return failed();
          resolve(result.value);
        } catch { failed(); }
      });
    });
    outbound.on('error', failed);
    outbound.end(payload);
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

const defaults = {
  spawn:(file, args) => spawnProcess(file, args, {stdio:'ignore', windowsHide:true}),
  command:driver, freePort,
  makeProfile:() => mkdtemp(join(tmpdir(), 'pmcp-e2e-oauth2-')),
  removeProfile:path => rm(path, {recursive:true, force:true, maxRetries:5, retryDelay:200}),
  pause:(ms, signal) => delay(ms, undefined, {signal}),
  exitWait:10000,
};

export class SignInBrowser {
  #driverPath;
  #io;
  #started = false;
  #process;
  #port;
  #session;
  #profile;
  #destroyed;

  constructor({env, ...io} = {}) {
    const directory = env?.CHROMEWEBDRIVER;
    if (env?.RUNNER_OS !== 'Windows' || typeof directory !== 'string' || !/^[A-Za-z]:\\[^"<>|?*\r\n]+$/.test(directory)) {
      throw Error('e2e-oauth2-browser-configuration-rejected');
    }
    this.#driverPath = win32.join(directory, 'chromedriver.exe');
    this.#io = {...defaults, ...io};
  }

  // One start per run. Returns the loopback port and session id the sign-in
  // boundary needs; any failure leaves cleanup to destroy().
  async start(signal) {
    if (this.#started || !(signal instanceof AbortSignal)) throw Error('e2e-oauth2-browser-start-rejected');
    this.#started = true;
    try {
      this.#profile = await this.#io.makeProfile();
      this.#port = await this.#io.freePort();
      this.#process = this.#io.spawn(this.#driverPath, ['--port=' + this.#port, '--allowed-ips=127.0.0.1']);
      const ready = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
      for (;;) {
        const status = await this.#io.command(this.#port, 'GET', '/status', undefined, ready).catch(() => null);
        if (status?.ready === true) break;
        await this.#io.pause(200, ready);
      }
      const created = await this.#io.command(this.#port, 'POST', '/session', {capabilities:{alwaysMatch:{
        browserName:'chrome', acceptInsecureCerts:false, pageLoadStrategy:'normal',
        'goog:chromeOptions':{args:['--headless=new', '--user-data-dir=' + this.#profile, '--no-first-run',
          '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--incognito']},
      }}}, signal);
      if (typeof created?.sessionId !== 'string' || !/^[a-f0-9]{32}$/.test(created.sessionId)) {
        throw Error('session');
      }
      this.#session = created.sessionId;
      return {port:this.#port, session:this.#session};
    } catch {
      throw Error('e2e-oauth2-browser-start-failed');
    }
  }

  // Idempotent. True only when the session, driver process and profile are
  // all gone, or nothing was started.
  destroy() {
    this.#destroyed ??= (async () => {
      if (!this.#started) return true;
      let clean = true;
      if (this.#session) {
        await this.#io.command(this.#port, 'DELETE', '/session/' + this.#session, undefined,
          AbortSignal.timeout(20000)).catch(() => { clean = false; });
      }
      if (this.#process) {
        const exited = this.#process.exitCode !== null || this.#process.signalCode !== null ||
          await new Promise(resolve => {
            const timer = setTimeout(() => resolve(false), this.#io.exitWait);
            this.#process.once('exit', () => { clearTimeout(timer); resolve(true); });
            if (!this.#process.kill()) { clearTimeout(timer); resolve(this.#process.exitCode !== null); }
          });
        if (!exited) clean = false;
      }
      if (this.#profile) await this.#io.removeProfile(this.#profile).catch(() => { clean = false; });
      return clean;
    })();
    return this.#destroyed;
  }
}
