import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Phase86RevocationChannel, requested} from '../../scripts/phase86-revocation-channel.mjs';

const sha = 'b'.repeat(40);
const env = {
  GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:'gunesis-game/pmcp',
  GITHUB_REF:'refs/heads/main', GITHUB_JOB:'live', RUNNER_OS:'Windows', GITHUB_RUN_ATTEMPT:'1',
  GITHUB_RUN_ID:'512', GITHUB_SHA:sha, GH_TOKEN:'fixture-metadata-token',
};
const jobs = steps => Response.json({total_count:1, jobs:[{name:'Phase 86 independent recovery', status:'in_progress', steps}]});

function github(outcomes) {
  const calls = [];
  let polls = 0;
  const request = async (url, options) => {
    calls.push({url, options});
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.GH_TOKEN);
    if (options.method === 'POST') return new Response('{}', {status:201});
    return outcomes[Math.min(polls++, outcomes.length - 1)]();
  };
  return {calls, request};
}

test('posts one status request for this run and acknowledges on the recovery step succeeding', async () => {
  const {calls, request} = github([
    () => jobs([{name:'Revoke workflow identity', status:'in_progress'}]),
    () => jobs([{name:'Revoke workflow identity', status:'completed', conclusion:'success'}]),
  ]);
  const channel = new Phase86RevocationChannel({env, request, pause:async () => {}});
  assert.equal(await channel.request('revoke', 30000), true);
  // The controller's cleanup revoke reuses the same acknowledged request.
  assert.equal(await channel.request('revoke', 30000), true);
  const posts = calls.filter(call => call.options.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'https://api.github.com/repos/gunesis-game/pmcp/statuses/' + sha);
  assert.deepEqual(JSON.parse(posts[0].options.body), {state:'pending', context:'phase86/revoke-workflow-identity',
    description:'Phase 86 controller request', target_url:'https://github.com/gunesis-game/pmcp/actions/runs/512'});
  assert.ok(calls.slice(1).every(call => call.url.endsWith('/actions/runs/512/attempts/1/jobs?per_page=100')));
});

test('a failed step, a finished recovery job or a rejected post is a refusal', async () => {
  for (const outcome of [
    () => jobs([{name:'Observe issued session', status:'completed', conclusion:'failure'}]),
    () => Response.json({total_count:1, jobs:[{name:'Phase 86 independent recovery', status:'completed', steps:[]}]}),
  ]) {
    const channel = new Phase86RevocationChannel({env, request:github([outcome]).request, pause:async () => {}});
    assert.equal(await channel.request('issued', 30000), false);
  }
  const rejected = new Phase86RevocationChannel({env, pause:async () => {},
    request:async () => new Response('{}', {status:403})});
  assert.equal(await rejected.request('revoke', 30000), false);
});

test('times out to false while the recovery step never completes', async () => {
  const channel = new Phase86RevocationChannel({env, pause:ms => new Promise(resolve => setTimeout(resolve, ms)),
    request:github([() => jobs([])]).request});
  assert.equal(await channel.request('revoke', 1000), false);
});

test('refuses the wrong runner, a held recovery credential or unknown requests', async () => {
  for (const patch of [{GITHUB_JOB:'recovery'}, {RUNNER_OS:'Linux'}, {GITHUB_RUN_ATTEMPT:'2'}, {GITHUB_SHA:'main'},
    {GH_TOKEN:''}, {PMCP_PHASE86_RECOVERY_TOKEN:'synthetic'}]) {
    assert.throws(() => new Phase86RevocationChannel({env:{...env, ...patch}}), {message:'phase86-channel-configuration-rejected'});
  }
  const channel = new Phase86RevocationChannel({env, request:() => assert.fail('request')});
  assert.equal(await channel.request('other', 30000), false);
  assert.equal(await channel.request('revoke', 999999), false);
});

test('requested() matches only this run\'s bot-created pending request', () => {
  const ok = {context:'phase86/issued-session', state:'pending', target_url:'https://github.com/gunesis-game/pmcp/actions/runs/7',
    creator:{login:'github-actions[bot]', type:'Bot'}};
  assert.equal(requested([ok], 'issued', '7'), true);
  assert.equal(requested([ok], 'revoke', '7'), false);
  assert.equal(requested([ok], 'issued', '8'), false);
  assert.equal(requested([{...ok, creator:{login:'github-actions[bot]', type:'User'}}], 'issued', '7'), false);
  assert.equal(requested(null, 'issued', '7'), false);
});
