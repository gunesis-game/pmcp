import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Phase86BotFightMode, phase86BotFightEntry} from '../../scripts/phase86-bot-fight-mode.mjs';

const token = 'fixture-token-' + 'b'.repeat(32);
const endpoint = 'https://api.cloudflare.com/client/v4/zones/81784ec15ea2fd442f7cf18b701be095/bot_management';
const json = (result, status = 200) => new Response(JSON.stringify({success:status === 200, errors:[], messages:[], result}), {
  status, headers:{'Content-Type':'application/json; charset=utf-8'}
});
const base = {enable_js:true, crawler_protection:'enabled', ai_bots_protection:'disabled', using_latest_model:true};

// A fake zone: GET returns the current state, PUT changes only fight_mode unless told otherwise.
function zone(fightMode, {failPuts = 0, failGets = 0, tamper = false} = {}) {
  const state = {...base, fight_mode:fightMode};
  const calls = [];
  const send = async (url, options) => {
    assert.equal(url, endpoint);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    calls.push(options.method + (options.body ? ' ' + options.body : ''));
    if (options.method === 'GET') {
      if (failGets-- > 0) return json(null, 500);
      return json({...state});
    }
    assert.equal(options.method, 'PUT');
    if (failPuts-- > 0) return json(null, 503);
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ['fight_mode']);
    state.fight_mode = body.fight_mode;
    if (tamper) state.crawler_protection = 'disabled';
    return json({...state});
  };
  return {state, calls, send};
}
const noPause = async () => {};

test('disable turns Bot Fight Mode off with one fight_mode-only update and verifies it', async () => {
  const z = zone(true);
  assert.equal(await new Phase86BotFightMode({token, approved:true}, z.send, noPause).disable(), 'disabled');
  assert.equal(z.state.fight_mode, false);
  assert.deepEqual(z.calls, ['GET', 'PUT {"fight_mode":false}', 'GET']);
});

test('disable leaves an already-off zone untouched', async () => {
  const z = zone(false);
  assert.equal(await new Phase86BotFightMode({token, approved:true}, z.send, noPause).disable(), 'already-off');
  assert.deepEqual(z.calls, ['GET']);
});

test('disable fails closed on provider errors or unexpected side effects', async () => {
  for (const options of [{failPuts:1}, {failGets:1}, {tamper:true}]) {
    const z = zone(true, options);
    await assert.rejects(new Phase86BotFightMode({token, approved:true}, z.send, noPause).disable(),
      {message:'phase86-bot-fight-disable-failed'});
  }
});

test('restore always ends with Bot Fight Mode on, retrying bounded failures', async () => {
  const off = zone(false);
  assert.equal(await new Phase86BotFightMode({token, approved:true}, off.send, noPause).restore(), 'restored');
  assert.equal(off.state.fight_mode, true);

  const on = zone(true);
  assert.equal(await new Phase86BotFightMode({token, approved:true}, on.send, noPause).restore(), 'on');
  assert.deepEqual(on.calls, ['GET']);

  const pauses = [];
  const flaky = zone(false, {failPuts:2});
  assert.equal(await new Phase86BotFightMode({token, approved:true}, flaky.send, async ms => { pauses.push(ms); }).restore(), 'restored');
  assert.deepEqual(pauses, [2000, 5000]);

  const broken = zone(false, {failPuts:10});
  await assert.rejects(new Phase86BotFightMode({token, approved:true}, broken.send, noPause).restore(),
    {message:'phase86-bot-fight-restore-failed'});
  assert.equal(broken.calls.filter(call => call.startsWith('PUT')).length, 4);
});

test('configuration is refused before any request', () => {
  for (const configuration of [{token, approved:false}, {token:'', approved:true}, {token:'bad\r\ntoken', approved:true}, {}]) {
    assert.throws(() => new Phase86BotFightMode(configuration, async () => assert.fail('request sent')),
      {message:'phase86-bot-fight-configuration-rejected'});
  }
});

test('entry removes the token from the environment and reports fixed messages', async () => {
  const z = zone(true);
  const written = [];
  const env = {PMCP_PHASE86_ZONE_TOKEN:token, GITHUB_OUTPUT:'out'};
  const make = configuration => new Phase86BotFightMode(configuration, z.send, noPause);
  const write = async (_file, text) => { written.push(text); };
  assert.deepEqual(await phase86BotFightEntry(['disable'], {env, make, write}),
    {exitCode:0, message:'phase86-bot-fight-disabled'});
  assert.equal(Object.hasOwn(env, 'PMCP_PHASE86_ZONE_TOKEN'), false);
  assert.deepEqual(written, ['bot_fight=disabled\n']);

  assert.deepEqual(await phase86BotFightEntry(['restore'], {env:{PMCP_PHASE86_ZONE_TOKEN:token}, make, write}),
    {exitCode:0, message:'phase86-bot-fight-restored'});
  assert.deepEqual(await phase86BotFightEntry(['restore'], {env:{}, write}),
    {exitCode:1, message:'phase86-bot-fight-configuration-rejected'});
  assert.deepEqual(await phase86BotFightEntry(['toggle'], {env:{}}),
    {exitCode:2, message:'phase86-bot-fight-context-rejected'});
});
