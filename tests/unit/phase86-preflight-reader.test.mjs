import assert from 'node:assert/strict';
import {test} from 'node:test';
import {phase86PreflightReader} from '../../scripts/phase86-preflight-reader.mjs';

const sha = 'a'.repeat(40);
const base = () => ({GITHUB_REPOSITORY:'gunesis-game/pmcp', GITHUB_SHA:sha, GH_TOKEN:'fixture-metadata-token',
  PMCP_PHASE86_PREFLIGHT_TOKEN:'fixture-token-' + 'b'.repeat(32)});

function io({main = sha, ref = 'refs/heads/main', status = 200} = {}) {
  const calls = [];
  return {calls, options:{
    utc:() => Date.parse('2026-12-05T10:00:02.400Z'),
    observation:{read:async signal => { assert.ok(signal instanceof AbortSignal); calls.push('cloudflare'); return {activeTraffic:100}; }},
    git:async args => { calls.push(args.join(' ')); return args[0] === 'rev-parse' ? sha + '\n' : 'PMCP CI evidence v2\nline\n'; },
    request:async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer fixture-metadata-token');
      return Response.json({ref, object:{sha:main}}, {status, headers:{date:'Sat, 05 Dec 2026 10:00:00 GMT'}});
    },
  }};
}

test('combines current main, checkout, the CI note and the Cloudflare state on every read', async () => {
  const env = base();
  const {calls, options} = io();
  const read = phase86PreflightReader({env, ...options});
  // The read-only token leaves the environment once the reader holds it.
  assert.equal(Object.hasOwn(env, 'PMCP_PHASE86_PREFLIGHT_TOKEN'), false);
  const expected = {activeTraffic:100, main:sha, checkout:sha, ciNote:'PMCP CI evidence v2\nline', clockOffset:2};
  assert.deepEqual(await read(), expected);
  assert.deepEqual(await read(), expected);
  assert.equal(calls.filter(call => call === 'cloudflare').length, 2);
  assert.ok(calls.includes('notes --ref=ci-evidence show ' + sha));
  assert.ok(calls.includes('https://api.github.com/repos/gunesis-game/pmcp/git/ref/heads/main'));
});

test('a failed or malformed main read throws, so the preflight denies', async () => {
  for (const patch of [{status:404}, {main:'main'}, {ref:'refs/heads/other'}]) {
    const {options} = io(patch);
    await assert.rejects(phase86PreflightReader({env:base(), ...options})());
  }
});

test('refuses the wrong repository or commit, no metadata token, or a held recovery credential', () => {
  for (const patch of [{GITHUB_REPOSITORY:'other/pmcp'}, {GITHUB_SHA:'main'}, {GH_TOKEN:''},
    {PMCP_PHASE86_RECOVERY_TOKEN:'synthetic'}]) {
    assert.throws(() => phase86PreflightReader({env:{...base(), ...patch}, ...io().options}),
      {message:'phase86-preflight-reader-rejected'});
  }
  // Without an approved version the Cloudflare reader refuses to construct.
  assert.throws(() => phase86PreflightReader({env:base(), git:io().options.git}),
    {message:'phase86-observation-configuration-rejected'});
});
