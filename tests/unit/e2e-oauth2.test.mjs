import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {desiredApplication} from '../../scripts/cicd/cloudflare-config.mjs';
import {RequestChannel, context, jobNamed, requested, runOf, runUrl} from '../../scripts/e2e-oauth2/channel.mjs';
import {boundaries} from '../../scripts/e2e-oauth2/controller.mjs';
import {configurationDigest, othersAdmit, preflightFailures, stageFacts} from '../../scripts/e2e-oauth2/preflight.mjs';
import {controllerState, identityClearanceMs, othersSurvived, recoveryArmed, recoveryEntry} from '../../scripts/e2e-oauth2/recovery.mjs';
import {oauthStage, stage} from '../../scripts/e2e-oauth2/stage.mjs';
import {missing} from '../../scripts/e2e-oauth2/verdict.mjs';

const config = loadConfig();
const commit = 'c'.repeat(40);
const env = {GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:'gunesis-game/pmcp', GITHUB_RUN_ID:'42', GITHUB_RUN_ATTEMPT:'2',
  PMCP_E2E_COMMIT:commit, GH_TOKEN:'gh-token'};

test('the stage is the release candidate from the config, never production', () => {
  assert.equal(stage.name, 'rc');
  assert.equal(stage.resource, 'https://pmcp-rc.gunesis.net/mcp');
  assert.equal(stage.metadata, 'https://pmcp-rc.gunesis.net/.well-known/cloudflare-access-protected-resource/mcp');
  assert.equal(stage.issuer, 'https://' + config.permanent.organization.auth_domain);
  assert.equal(stage.testIdentity, config.temporary.test_identity.email);
  assert.ok(!stage.members.includes(stage.testIdentity));
  assert.equal(stage.callbacks.length, 3);
  assert.throws(() => oauthStage('production', config), /never signs in to production/);
  assert.throws(() => oauthStage('elsewhere', config), /unknown stage/);
});

test('channel requests are this run attempt\'s, per mode, from the Actions bot', () => {
  const run = runOf(env, 'normal');
  assert.throws(() => runOf(env, 'live'), /rejected/);
  assert.throws(() => runOf({...env, PMCP_E2E_COMMIT:'main'}, 'normal'), /rejected/);
  const status = {context:context('normal', 'revoke'), state:'pending', target_url:runUrl('42', '2'),
    creator:{login:'github-actions[bot]', type:'Bot'}};
  assert.equal(requested([status], run, 'revoke'), true);
  assert.equal(requested([status], runOf(env, 's2-drill'), 'revoke'), false);
  assert.equal(requested([{...status, target_url:runUrl('42', '1')}], run, 'revoke'), false);
  assert.equal(requested([{...status, creator:{login:'someone', type:'User'}}], run, 'revoke'), false);
  assert.equal(requested([status], run, 'issued'), false);
});

test('jobs are found by their own name under the callers\' prefixes, once', () => {
  const jobs = [{name:'Release candidate / E2E OAuth2 · normal / OAuth2 recovery (normal)'}, {name:'OAuth2 controller (s2-drill)'}];
  assert.equal(jobNamed(jobs, 'OAuth2 recovery (normal)'), jobs[0]);
  assert.equal(jobNamed(jobs, 'OAuth2 controller (s2-drill)'), jobs[1]);
  assert.equal(jobNamed(jobs, 'OAuth2 recovery (s2-drill)'), undefined);
  assert.throws(() => jobNamed([...jobs, {name:'x / OAuth2 recovery (normal)'}], 'OAuth2 recovery (normal)'), /duplicate/);
});

test('the controller posts one status per request and reads the recovery step\'s outcome', async () => {
  const calls = [];
  const job = conclusion => ({jobs:[{name:'A / OAuth2 recovery (normal)', status:'in_progress',
    steps:[{name:'Serve the preflight before sign-in', status:'completed', conclusion}]}]});
  for (const [conclusion, expected] of [['success', true], ['failure', false]]) {
    const channel = new RequestChannel(runOf(env, 'normal'), {pause:async () => {}, request:async (url, options) => {
      calls.push([options.method, url, options.body && JSON.parse(options.body)]);
      return options.method === 'POST' ? {status:201} : {ok:true, json:async () => job(conclusion)};
    }});
    assert.equal(await channel.request('preflight-signin', 60000), expected);
    assert.equal(await channel.request('preflight-signin', 60000), expected);
  }
  const posts = calls.filter(([method]) => method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0][1], 'https://api.github.com/repos/gunesis-game/pmcp/statuses/' + commit);
  assert.deepEqual(posts[0][2], {state:'pending', context:'e2e-oauth2/normal/preflight-signin',
    description:'e2e-oauth2 controller request', target_url:runUrl('42', '2')});
  assert.ok(calls.some(([, url]) => url.endsWith('/actions/runs/42/attempts/2/jobs?per_page=100')));
  assert.equal(await new RequestChannel(runOf(env, 'normal')).request('unknown', 60000), false);
});

// A stage exactly as configured, with the test identity admitted for the run.
function observed(change = {}) {
  const pinId = 'p-1', policyId = 'pol-1';
  const desired = desiredApplication(config, 'rc', [pinId], policyId);
  const include = [...stage.members, stage.testIdentity].map(email => ({email:{email}}));
  const app = {...desired, id:'11111111-2222-3333-4444-555555555555', aud:'a'.repeat(64),
    policies:[{id:policyId, precedence:1, decision:'allow', reusable:true, include, exclude:[], require:[]}]};
  const production = {id:'99999999-2222-3333-4444-555555555555', type:'mcp', name:'PMCP',
    policies:[{decision:'allow', include:stage.members.map(email => ({email:{email}}))}]};
  const version = {id:'v-1', annotations:{'workers/tag':commit}, resources:{bindings:[
    {type:'plain_text', name:'PMCP_RESOURCE_URL', text:stage.resource},
    {type:'plain_text', name:'PMCP_ACCESS_ISSUER', text:stage.issuer},
    {type:'plain_text', name:'PMCP_ACCESS_AUDIENCE', text:app.aud}]}};
  const note = ['PMCP CI evidence v2', 'commit: ' + commit, 'ref: refs/heads/main', 'event: push', 'workflow: CI',
    'run: https://github.com/gunesis-game/pmcp/actions/runs/7 (attempt 1)', 'recorded_utc: 2026-12-06T10:00:00.000Z',
    'toolchain: node v26.13.1, pnpm 12.24.0', 'tests: tests 3, pass 3, fail 0, cancelled 0, skipped 0, todo 0',
    'audit (high): No known vulnerabilities found',
    'passed stages: build, unit tests, Linux integration tests, Windows integration tests'].join('\n') + '\n';
  return {app, apps:[app, production], providers:[{id:pinId, type:'onetimepin'}, {id:'c-1', type:'cloudflare'}],
    deployment:{versions:[{version_id:'v-1', percentage:100}]}, version,
    subdomain:{enabled:false, previews_enabled:false}, ciNote:note, ...change};
}

test('the preflight passes only for the configured stage at the commit under test', () => {
  const expected = {config, stage, commit};
  assert.deepEqual(preflightFailures(observed(), expected), []);
  const base = observed();
  const cases = [
    ['application', {app:{...base.app, oauth_configuration:{...base.app.oauth_configuration,
      dynamic_client_registration:{...base.app.oauth_configuration.dynamic_client_registration, allow_any_on_localhost:true}}}}],
    ['admitted identities', {app:{...base.app, policies:[{...base.app.policies[0], include:[{email:{email:stage.members[0]}}]}]}}],
    ['test identity admitted only by this application', {apps:[base.app, {id:'x', type:'self_hosted',
      policies:[{decision:'allow', include:[{everyone:{}}]}]}]}],
    ['one deployment at 100%', {deployment:{versions:[{version_id:'v-1', percentage:50}, {version_id:'v-2', percentage:50}]}}],
    ['version is the commit under test', {version:{...base.version, annotations:{'workers/tag':'d'.repeat(40)}}}],
    ['version bindings', {version:{...base.version, resources:{bindings:base.version.resources.bindings.slice(1)}}}],
    ['workers.dev and previews off', {subdomain:{enabled:true, previews_enabled:false}}],
    ['CI evidence note', {ciNote:''}],
  ];
  for (const [name, change] of cases) assert.deepEqual(preflightFailures(observed(change), expected), [name], name);
  assert.deepEqual(stageFacts(base), {appId:base.app.id, audience:base.app.aud, digest:configurationDigest(base.app)});
});

test('another application admitting the test identity, in any spelling, fails closed', () => {
  const app = {id:'a', policies:[]};
  const other = include => [app, {id:'b', type:'mcp', policies:[{decision:'allow', include}]}];
  assert.equal(othersAdmit(other([{email:{email:'someone@gmail.com'}}]), 'a', stage.testIdentity), false);
  assert.equal(othersAdmit(other([{email:{email:stage.testIdentity.replace('@', '+x@').toUpperCase()}}]), 'a', stage.testIdentity), true);
  assert.equal(othersAdmit(other([{email_domain:{domain:'gmail.com'}}]), 'a', stage.testIdentity), true);
  assert.throws(() => othersAdmit([{id:'b'}], 'a', stage.testIdentity), /apps/);
});

test('the recovery job reads the controller\'s completion and its own arming', () => {
  const controller = (conclusion, clean) => [{name:'X / OAuth2 controller (normal)', status:'completed', conclusion,
    steps:clean ? [{name:'Confirm clean completion', status:'completed', conclusion:'success'}] : []}];
  assert.equal(controllerState(controller('success', true), 'normal'), 'clear');
  assert.equal(controllerState(controller('success', false), 'normal'), 'required');
  assert.equal(controllerState(controller('failure', true), 'normal'), 'required');
  assert.equal(controllerState([{name:'OAuth2 controller (normal)', status:'in_progress'}], 'normal'), 'waiting');
  const now = Date.parse('2026-12-06T12:00:00Z');
  const recovery = (age, status = 'in_progress') => [{name:'Y / OAuth2 recovery (normal)', status, steps:[
    {name:'Serve the preflight before sign-in', status:'in_progress', started_at:new Date(now - age).toISOString()}]}];
  assert.equal(recoveryArmed(recovery(1000), 'OAuth2 recovery (normal)', 'Serve the preflight before sign-in', now), 'armed');
  assert.equal(recoveryArmed(recovery(181000), 'OAuth2 recovery (normal)', 'Serve the preflight before sign-in', now), 'closed');
  assert.equal(recoveryArmed(recovery(1000, 'completed'), 'OAuth2 recovery (normal)', 'Serve the preflight before sign-in', now), 'closed');
  assert.equal(recoveryArmed([], 'OAuth2 recovery (normal)', 'Serve the preflight before sign-in', now), 'waiting');
  assert.equal(othersSurvived({a:['1']}, {a:['1', '2']}), true);
  assert.equal(othersSurvived({a:['1']}, {a:[]}), false);
  assert.equal(othersSurvived({}, {}), false);
});

test('arming waits out the revocation bound before any Cloudflare call', async () => {
  const waited = [];
  const send = globalThis.fetch;
  globalThis.fetch = async () => { throw Error('no Cloudflare call before the wait'); };
  try {
    await assert.rejects(recoveryEntry(['arm'], {env:{...env, PMCP_E2E_MODE:'normal', CLOUDFLARE_API_TOKEN:'synthetic_'.padEnd(40, 'x')},
      write:async () => {}, wait:async ms => { waited.push(ms); throw Error('stop after the wait'); }}), /stop after the wait/);
  } finally { globalThis.fetch = send; }
  assert.deepEqual(waited, [identityClearanceMs]);
  assert.ok(identityClearanceMs >= 75000);
});

test('the controller asks for the sign-in preflight first, the exchange preflight second, nothing after', async () => {
  const asked = [];
  const channel = {request:async (kind, ms) => { asked.push([kind, ms]); return true; }};
  const local = {RUNNER_OS:'Windows', PMCP_PHASE86_GMAIL_ADDRESS:stage.testIdentity, PMCP_PHASE86_GMAIL_APP_PASSWORD:'abcdabcdabcdabcd'};
  const io = boundaries({env:local, run:runOf(env, 'normal'), audience:'a'.repeat(64), channel, browser:{}});
  assert.ok(!Object.hasOwn(local, 'PMCP_PHASE86_GMAIL_APP_PASSWORD'));
  assert.equal(await io.preflight({}), true);
  assert.equal(await io.preflight({}), true);
  assert.equal(await io.preflight({}), false);
  await io.identify();
  await io.revoke();
  assert.deepEqual(asked, [['preflight-signin', 60000], ['preflight-exchange', 20000], ['issued', 60000], ['revoke', 5000]]);
  assert.throws(() => boundaries({env:{...local}, run:runOf(env, 'normal'), audience:'short', channel}), /audience/);
});

test('each mode passes only with every one of its checks in the note', () => {
  const normal = ['outcome: pass', 'Gmail email claim (Access application token): gmail-email-claim',
    'MCP calls (tools/list, tools/call search_guide): mcp-calls-passed', 'S1: observed', 'S3: observed',
    'S4: observed', 'S5: observed', 'S6: recorded'].join('\n');
  assert.deepEqual(missing('normal', normal), []);
  assert.deepEqual(missing('normal', normal.replace('S4: observed', 'S4: not-observed')), ['S4: observed']);
  assert.deepEqual(missing('s2-drill', normal), ['drill: ambiguous-issuance (exchanged grant discarded unused)',
    'S2: observed (induced by the drill)']);
  assert.throws(() => missing('live', normal), /unknown mode/);
});
