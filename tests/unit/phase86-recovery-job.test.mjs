import assert from 'node:assert/strict';
import {test} from 'node:test';
import {phase86RecoveryEntry, recoveryGate} from '../../scripts/phase86-recovery-job.mjs';

const now = Date.parse('2026-12-05T12:00:00Z');
const finished = name => ({name,status:'completed',conclusion:'success'});
const running = (name, age) => ({name,status:'in_progress',started_at:new Date(now - age).toISOString()});
const arm = finished('Arm app-scoped recovery');
const clean = finished('Confirm clean Phase 86 completion');
const watch = 'Observe issued session';
const recovery = (status, steps) => ({name:'Phase 86 independent recovery',status,steps});
const controller = (status, conclusion, steps = []) => ({name:'Windows Phase 86 controller',status,conclusion,steps});
const env = {
  GITHUB_ACTIONS:'true',
  GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_REPOSITORY:'gunesis-game/pmcp',
  GITHUB_REF:'refs/heads/main',
  GITHUB_RUN_ATTEMPT:'1',
  GITHUB_RUN_ID:'512',
  GITHUB_SHA:'a'.repeat(40),
  GITHUB_JOB:'recovery',
  RUNNER_OS:'Linux',
  PMCP_PHASE86_RECOVERY_MODE:'signin',
};

test('controller starts only while the independent watcher is armed and has runway', () => {
  const gate = jobs => recoveryGate(jobs, 'wait-for-arm', now);
  assert.equal(gate([recovery('queued',[])]), 'waiting');
  assert.equal(gate([recovery('in_progress',[arm])]), 'waiting');
  assert.equal(gate([recovery('in_progress',[arm,running(watch,1000)])]), 'armed');
  assert.equal(gate([recovery('completed',[arm,running(watch,1000)])]), 'closed');
  assert.equal(gate([recovery('in_progress',[arm,running(watch,90001)])]), 'closed');
  assert.equal(gate([recovery('in_progress',[arm,running(watch,-1000)])]), 'closed');
});

test('recovery requires a separate completed-controller cleanup marker', () => {
  const gate = job => recoveryGate([job], 'watch', now);
  assert.equal(gate(controller('in_progress',null)), 'waiting');
  assert.equal(gate(controller('completed','success',[clean])), 'clear');
  assert.equal(gate(controller('completed','skipped')), 'clear');
  for (const outcome of ['success','failure','cancelled','timed_out']) {
    assert.equal(gate(controller('completed',outcome)), 'required');
  }
});

test('runner loss stages only a fixed recovery decision on the independent Linux job', async () => {
  const writes = [];
  const result = await phase86RecoveryEntry(['watch'], {
    env:{...env,GH_TOKEN:'fixture-metadata-token',GITHUB_OUTPUT:'job-output'},
    readJobs:async () => [controller('completed','cancelled')],
    write:async (...args) => { writes.push(args); },
    makeRevoker:() => assert.fail('metadata step must not read the recovery credential'),
  });
  assert.deepEqual(result,{exitCode:0,message:'phase86-recovery-observation-complete'});
  assert.deepEqual(writes,[['job-output','recovery=required\n','utf8']]);
});

test('the recovery credential is consumed only when arming or recovering on the approved job', async () => {
  let revocations = 0;
  const testToken = 'synthetic-token';
  const policyToken = 'synthetic-policy-token';
  const makeRevoker = options => {
    assert.equal(options.approved,true);
    assert.equal(options.token,testToken);
    return {revoke:async () => { revocations++; return true; }};
  };
  const identityConfigs = [];
  const makeIdentityRevoker = options => {
    identityConfigs.push(options);
    return {
      identities:async () => {
        if (identityConfigs.length > 1) throw Error('identity-unavailable');
      },
      revokeWorkflow:async () => assert.fail('identity revocation needs identities first'),
    };
  };
  const armEnv = {...env,PMCP_PHASE86_RECOVERY_TOKEN:testToken,PMCP_PHASE86_PREFLIGHT_TOKEN:policyToken};
  assert.deepEqual(await phase86RecoveryEntry(['arm'], {env:armEnv,makeRevoker,makeIdentityRevoker}),
    {exitCode:0,message:'phase86-recovery-armed'});
  assert.equal(revocations,0);
  assert.equal(Object.hasOwn(armEnv,'PMCP_PHASE86_RECOVERY_TOKEN'),false);
  assert.equal(Object.hasOwn(armEnv,'PMCP_PHASE86_PREFLIGHT_TOKEN'),false);
  const revokeEnv = {...env,PMCP_PHASE86_RECOVERY_TOKEN:testToken,PMCP_PHASE86_PREFLIGHT_TOKEN:policyToken,PMCP_PHASE86_RECOVERY_REQUIRED:'required'};
  // Per-identity recovery failed, so app-wide containment runs once.
  assert.deepEqual(await phase86RecoveryEntry(['revoke'], {env:revokeEnv,makeRevoker,makeIdentityRevoker}),
    {exitCode:0,message:'phase86-recovery-acknowledged'});
  assert.equal(revocations,1);
  assert.equal(identityConfigs.length,2);
  for (const options of identityConfigs) {
    assert.deepEqual(options,{token:testToken,policyToken,approved:true,
      workflowFingerprint:'c82d225fa10ef96214f77ee2192777565db2bbfede2fde7bfed8b16056e263ba'});
  }
  assert.equal(Object.hasOwn(revokeEnv,'PMCP_PHASE86_RECOVERY_TOKEN'),false);
});

test('wrong runner, reruns, dry mode and mixed credentials fail before any credential access', async () => {
  const rejected = {exitCode:2,message:'phase86-recovery-context-rejected'};
  for (const patch of [{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_JOB:'live'},{RUNNER_OS:'Windows'},
    {PMCP_PHASE86_RECOVERY_MODE:'dry'},{PMCP_PHASE86_GMAIL_ADDRESS:'unexpected'}]) {
    const unsafe = {...env,...patch};
    Object.defineProperty(unsafe,'PMCP_PHASE86_RECOVERY_TOKEN',{get() { throw Error('unexpected secret read'); }});
    assert.deepEqual(await phase86RecoveryEntry(['arm'], {env:unsafe}),rejected);
  }
  assert.deepEqual(await phase86RecoveryEntry(['revoke'], {env}),rejected);
  assert.deepEqual(await phase86RecoveryEntry(['watch'], {
    env:{...env,PMCP_PHASE86_RECOVERY_TOKEN:'unexpected'},
  }),rejected);
});

test('Windows can only observe a fresh arm marker and never load the recovery token', async () => {
  const win = {...env,GITHUB_JOB:'live',RUNNER_OS:'Windows',GH_TOKEN:'fixture-metadata-token'};
  const readJobs = async () => [recovery('in_progress',[arm,running(watch,now - Date.now() + 1000)])];
  const makeRevoker = () => assert.fail('controller must not access the recovery boundary');
  assert.deepEqual(await phase86RecoveryEntry(['wait-for-arm'], {env:win,readJobs,makeRevoker}),
    {exitCode:0,message:'phase86-recovery-armed'});
  assert.deepEqual(await phase86RecoveryEntry(['wait-for-arm'], {
    env:{...win,PMCP_PHASE86_RECOVERY_TOKEN:'unexpected'},readJobs,makeRevoker,
  }),{exitCode:2,message:'phase86-recovery-context-rejected'});
});

test('per-identity recovery revokes only the workflow identity and skips app-wide containment once cleared', async () => {
  const calls = [];
  const identity = remaining => {
    let revoked = false;
    return {
      identities:async () => { calls.push('identities'); return {workflow:'w',others:['o']}; },
      revokeWorkflow:async () => { calls.push('revoke_user'); revoked = true; return true; },
      sessions:async which => {
        calls.push('sessions:' + which);
        return {w:revoked ? remaining : ['e'.repeat(64), 'f'.repeat(64)]};
      },
    };
  };
  const run = async remaining => {
    calls.length = 0;
    let appWide = 0;
    const outputs = [];
    const result = await phase86RecoveryEntry(['revoke'], {
      env:{...env,PMCP_PHASE86_RECOVERY_TOKEN:'synthetic-token',PMCP_PHASE86_RECOVERY_REQUIRED:'required',
        GITHUB_OUTPUT:'job-output'},
      makeIdentityRevoker:() => identity(remaining),
      makeRevoker:() => ({revoke:async () => { appWide++; return true; }}),
      wait:async ms => { calls.push('wait:' + ms); },
      write:async (path, text) => { outputs.push(text); },
    });
    return {result, appWide, outputs};
  };
  const cleared = await run([]);
  assert.deepEqual(cleared,{result:{exitCode:0,message:'phase86-recovery-identity-revoked'},appWide:0,
    outputs:['s2=cleared\ns2_before=2\n']});
  // S2: the sessions are counted, revoke_user is called exactly once, then the bound and the check.
  assert.deepEqual(calls,['identities','sessions:workflow','revoke_user','wait:75000','sessions:workflow']);
  // A PMCP session that survives the bound falls back to app-wide containment.
  const remaining = await run(['f'.repeat(64)]);
  assert.deepEqual(remaining,{result:{exitCode:0,message:'phase86-recovery-acknowledged'},appWide:1,
    outputs:['s2=containment\ns2_before=2\n']});
  assert.equal(calls.filter(call => call === 'revoke_user').length,1);
});

const sha = 'a'.repeat(40);
const fp = c => c.repeat(64);
const requestEnv = {...env, PMCP_PHASE86_RECOVERY_MODE:'live', GITHUB_SHA:sha, GH_TOKEN:'fixture-metadata-token',
  GITHUB_OUTPUT:'job-output', PMCP_PHASE86_RECOVERY_TOKEN:'synthetic-token'};
const status = (context, patch = {}) => ({context, state:'pending',
  target_url:'https://github.com/gunesis-game/pmcp/actions/runs/512', creator:{login:'github-actions[bot]', type:'Bot'}, ...patch});
const fakeIdentity = ({workflowSessions = [[]], others = {[fp('o')]:[fp('1')]}, revoke = async () => true} = {}) => {
  const calls = [];
  let reads = 0;
  return {calls, make:() => ({
    identities:async () => { calls.push('identities'); return {}; },
    sessions:async which => {
      calls.push('sessions:' + which);
      return which === 'workflow' ? {[fp('w')]:workflowSessions[Math.min(reads++, workflowSessions.length - 1)]} : others;
    },
    revokeWorkflow:async () => { calls.push('revoke_user'); return revoke(); },
  })};
};
const serve = async (operation, {identity, statuses = [], jobs = [controller('in_progress',null)], extraEnv = {}} = {}) => {
  const writes = [];
  const result = await phase86RecoveryEntry([operation], {
    env:{...requestEnv, ...extraEnv}, makeIdentityRevoker:identity.make,
    makeRevoker:() => ({revoke:async () => assert.fail('app-wide revoke is not part of this step')}),
    readStatuses:async () => statuses, readJobs:async () => jobs, pause:async () => {},
    write:async (_file, text) => { writes.push(text); },
  });
  return {result, writes};
};

test('arming a live run records the workflow identity sessions before issuance', async () => {
  const identity = fakeIdentity({workflowSessions:[[fp('1'), fp('2')]]});
  const {result, writes} = await serve('arm', {identity});
  assert.deepEqual(result, {exitCode:0,message:'phase86-recovery-armed'});
  assert.deepEqual(writes, ['workflow_before=' + fp('1') + ',' + fp('2') + '\n']);
});

test('an issued-session request confirms a new workflow session and records the others', async () => {
  const identity = fakeIdentity({workflowSessions:[[fp('1'), fp('2')]]});
  const {result, writes} = await serve('observe-issued', {identity,
    statuses:[status('phase86/issued-session')], extraEnv:{PMCP_PHASE86_WORKFLOW_BEFORE:fp('1')}});
  assert.deepEqual(result, {exitCode:0,message:'phase86-recovery-issued-session-confirmed'});
  assert.deepEqual(writes, ['issued=confirmed\nothers_before=' + JSON.stringify({[fp('o')]:[fp('1')]}) + '\n']);
  assert.deepEqual(identity.calls, ['identities','sessions:workflow','sessions:others']);

  const unchanged = await serve('observe-issued', {identity:fakeIdentity({workflowSessions:[[fp('1')]]}),
    statuses:[status('phase86/issued-session')], extraEnv:{PMCP_PHASE86_WORKFLOW_BEFORE:fp('1')}});
  assert.deepEqual(unchanged.result, {exitCode:1,message:'phase86-recovery-unconfirmed'});
});

test('only this run\'s controller request is served; a finished controller ends the wait', async () => {
  for (const patch of [{context:'phase86/other'}, {state:'success'}, {target_url:'https://github.com/gunesis-game/pmcp/actions/runs/513'},
    {creator:{login:'someone', type:'User'}}]) {
    const identity = fakeIdentity();
    const {result, writes} = await serve('revoke-workflow', {identity,
      statuses:[status('phase86/revoke-workflow-identity', patch)], jobs:[controller('completed','failure')]});
    assert.deepEqual(result, {exitCode:0,message:'phase86-recovery-not-requested'});
    assert.deepEqual(writes, ['revoke=not-requested\n']);
    assert.ok(!identity.calls.includes('revoke_user'));
  }
});

test('a revocation request sends revoke_user once and acknowledges through the step outcome', async () => {
  const identity = fakeIdentity();
  const {result, writes} = await serve('revoke-workflow', {identity, statuses:[status('phase86/revoke-workflow-identity')]});
  assert.deepEqual(result, {exitCode:0,message:'phase86-recovery-identity-revoked'});
  assert.deepEqual(writes, ['revoke=acknowledged\n']);
  assert.deepEqual(identity.calls, ['identities','revoke_user']);
  const failing = await serve('revoke-workflow', {identity:fakeIdentity({revoke:async () => { throw Error('denied'); }}),
    statuses:[status('phase86/revoke-workflow-identity')]});
  assert.deepEqual(failing.result, {exitCode:1,message:'phase86-recovery-unconfirmed'});
});

test('non-interference requires every earlier session of the other identities to survive', async () => {
  const before = JSON.stringify({[fp('o')]:[fp('1')]});
  const kept = await serve('confirm-others', {identity:fakeIdentity({others:{[fp('o')]:[fp('1'), fp('2')]}}),
    extraEnv:{PMCP_PHASE86_OTHERS_BEFORE:before}});
  assert.deepEqual(kept.result, {exitCode:0,message:'phase86-recovery-others-unchanged'});
  assert.deepEqual(kept.writes, ['others_unchanged=true\n']);
  const lost = await serve('confirm-others', {identity:fakeIdentity({others:{[fp('o')]:[fp('2')]}}),
    extraEnv:{PMCP_PHASE86_OTHERS_BEFORE:before}});
  assert.deepEqual(lost.result, {exitCode:1,message:'phase86-recovery-unconfirmed'});
  assert.deepEqual(lost.writes, ['others_unchanged=false\n']);
});

test('request operations refuse a run without an exact commit', async () => {
  const {result} = await serve('revoke-workflow', {identity:fakeIdentity(), extraEnv:{GITHUB_SHA:'main'}});
  assert.deepEqual(result, {exitCode:2,message:'phase86-recovery-context-rejected'});
});

test('a signin run never sends a request: its steps hold the arming position without touching Cloudflare', async () => {
  const signinEnv = {PMCP_PHASE86_RECOVERY_MODE:'signin'};
  const pauses = [];
  let reads = 0;
  // The controller is still running for two reads, then ends; the hold returns then.
  const jobs = async () => reads++ < 2 ? [controller('in_progress',null)] : [controller('completed','failure')];
  const identity = {make:() => ({identities:async () => assert.fail('no Cloudflare call in signin'),
    sessions:async () => assert.fail('no Cloudflare call in signin'), revokeWorkflow:async () => assert.fail('no revoke')})};
  for (const operation of ['observe-issued', 'revoke-workflow']) {
    const writes = [];
    const result = await phase86RecoveryEntry([operation], {env:{...requestEnv, ...signinEnv}, makeIdentityRevoker:identity.make,
      makeRevoker:() => ({revoke:async () => assert.fail('no app-wide revoke')}), readStatuses:async () => assert.fail('no request in signin'),
      readJobs:jobs, pause:async ms => { pauses.push(ms); }, write:async (_file, text) => { writes.push(text); }});
    assert.deepEqual(result, {exitCode:0,message:'phase86-recovery-not-requested'});
    assert.deepEqual(writes, [(operation === 'observe-issued' ? 'issued' : 'revoke') + '=not-requested\n']);
  }
  // Only the first step waited; it polled the jobs every 4 s until the controller ended.
  assert.deepEqual(pauses, [4000, 4000]);
});
