import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {cloudflareResult} from './phase86-access-api.mjs';

// Bot Fight Mode on the gunesis.net zone challenges the headless sign-in
// browser at pmcp.gunesis.net/cdn-cgi/access/authorized (HTTP 403), and on the
// Free plan it cannot be skipped by rule. The operator approved turning it off
// only while the Phase 86 controller runs and turning it back on afterwards,
// whatever the outcome (2026-12-06).
const zoneId = '81784ec15ea2fd442f7cf18b701be095';
const endpoint = 'https://api.cloudflare.com/client/v4/zones/' + zoneId + '/bot_management';
const tokenPattern = /^[A-Za-z0-9_-]{20,512}$/;
const maxBytes = 16384;
// Fields Cloudflare computes; every other field must be unchanged by a toggle.
const computed = new Set(['fight_mode', 'using_latest_model', 'stale_zone_configuration']);
const restoreAttempts = [0, 2000, 5000, 10000];

const comparable = config => JSON.stringify(Object.keys(config).filter(key => !computed.has(key)).sort()
  .map(key => [key, config[key]]));

export class Phase86BotFightMode {
  #token;
  #send;
  #pause;

  constructor({token, approved} = {}, send = fetch, pause = ms => delay(ms)) {
    if (approved !== true || typeof token !== 'string' || !tokenPattern.test(token) ||
        typeof send !== 'function' || typeof pause !== 'function') {
      throw Error('phase86-bot-fight-configuration-rejected');
    }
    this.#token = token;
    this.#send = send;
    this.#pause = pause;
  }

  async #request(method, body) {
    const config = await cloudflareResult(await this.#send(endpoint, {
      method, redirect:'error', credentials:'omit', signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer ' + this.#token, Accept:'application/json',
        ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {body:JSON.stringify(body)} : {}),
    }), maxBytes);
    // The update's own response is not relied on; the following read verifies it.
    if (body) return null;
    if (typeof config !== 'object' || Array.isArray(config) || typeof config.fight_mode !== 'boolean') {
      throw Error('cloudflare-response-rejected');
    }
    return config;
  }

  async #set(enabled, before) {
    await this.#request('PUT', {fight_mode:enabled});
    const after = await this.#request('GET');
    if (after.fight_mode !== enabled || comparable(after) !== comparable(before)) throw Error('verify');
  }

  // Returns 'disabled', or 'already-off' when the zone was off before the run.
  async disable() {
    try {
      const before = await this.#request('GET');
      if (!before.fight_mode) return 'already-off';
      await this.#set(false, before);
      return 'disabled';
    } catch {
      throw Error('phase86-bot-fight-disable-failed');
    }
  }

  // Always ends with Bot Fight Mode on, retrying a bounded number of times:
  // leaving the zone unprotected is the failure that matters.
  async restore() {
    for (const wait of restoreAttempts) {
      try {
        if (wait) await this.#pause(wait);
        const before = await this.#request('GET');
        if (before.fight_mode) return 'on';
        await this.#set(true, before);
        return 'restored';
      } catch {
        // Provider bodies and transport exceptions can contain sensitive data.
      }
    }
    throw Error('phase86-bot-fight-restore-failed');
  }
}

export async function phase86BotFightEntry(args, {env = process.env, make = configuration =>
  new Phase86BotFightMode(configuration), write = appendFile} = {}) {
  const [operation, ...extra] = args;
  if (extra.length || !['disable', 'restore'].includes(operation)) {
    return {exitCode:2, message:'phase86-bot-fight-context-rejected'};
  }
  const token = env.PMCP_PHASE86_ZONE_TOKEN;
  delete env.PMCP_PHASE86_ZONE_TOKEN;
  try {
    const mode = make({token, approved:true});
    const state = operation === 'disable' ? await mode.disable() : await mode.restore();
    if (env.GITHUB_OUTPUT) await write(env.GITHUB_OUTPUT, 'bot_fight=' + state + '\n', 'utf8');
    return {exitCode:0, message:'phase86-bot-fight-' + state};
  } catch (error) {
    const known = ['phase86-bot-fight-disable-failed', 'phase86-bot-fight-restore-failed',
      'phase86-bot-fight-configuration-rejected'];
    return {exitCode:1, message:known.includes(error?.message) ? error.message : 'phase86-bot-fight-' + operation + '-failed'};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {exitCode, message} = await phase86BotFightEntry(process.argv.slice(2));
  console.log(message);
  process.exitCode = exitCode;
}
