import assert from 'node:assert/strict';
import {test} from 'node:test';
import {phase86RecoveryEntry, recoveryGate} from '../../scripts/phase86-recovery-job.mjs';

const now = Date.parse('2026-12-05T12:00:00Z');
const finished = name => ({name,status:'completed',conclusion:'success'});
const running = (name, age) => ({name,status:'in_progress',started_at:new Date(now - age).toISOString()});
const arm = finished('Arm app-scoped recovery');
const clean = finished('Confirm clean Phase 86 completion');
const watch = 'Observe controller completion';
const recovery = (status, steps) => ({name:'Phase 86 independent recovery',status,steps});
const controller = (status, conclusion, steps = []) => ({name:'Windows Phase 86 controller',status,conclusion,steps});
const env = {
  GITHUB_ACTIONS:'true',
  GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_REPOSITORY:'gunesis-game/pmcp',
  GITHUB_REF:'refs/heads/main',
  GITHUB_RUN_ATTEMPT:'1',
  GITHUB_RUN_ID:'512',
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
  const makeRevoker = options => {
    assert.equal(options.approved,true);
    assert.equal(options.token,testToken);
    return {revoke:async () => { revocations++; return true; }};
  };
  const identityConfigs = [];
  const makeIdentityRevoker = options => {
    identityConfigs.push(options);
    return {
      identities:async () => { throw Error('identity-unavailable'); },
      revokeWorkflow:async () => assert.fail('identity revocation needs identities first'),
    };
  };
  const armEnv = {...env,PMCP_PHASE86_RECOVERY_TOKEN:testToken};
  assert.deepEqual(await phase86RecoveryEntry(['arm'], {env:armEnv,makeRevoker,makeIdentityRevoker}),
    {exitCode:0,message:'phase86-recovery-armed'});
  assert.equal(revocations,0);
  assert.equal(Object.hasOwn(armEnv,'PMCP_PHASE86_RECOVERY_TOKEN'),false);
  const revokeEnv = {...env,PMCP_PHASE86_RECOVERY_TOKEN:testToken,PMCP_PHASE86_RECOVERY_REQUIRED:'required'};
  // Per-identity recovery failed, so app-wide containment runs once.
  assert.deepEqual(await phase86RecoveryEntry(['revoke'], {env:revokeEnv,makeRevoker,makeIdentityRevoker}),
    {exitCode:0,message:'phase86-recovery-acknowledged'});
  assert.equal(revocations,1);
  assert.equal(identityConfigs.length,2);
  for (const options of identityConfigs) {
    assert.deepEqual(options,{token:testToken,approved:true,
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
  const identity = remaining => ({
    identities:async () => { calls.push('identities'); return {workflow:'w',others:['o']}; },
    revokeWorkflow:async () => { calls.push('revoke_user'); return true; },
    sessions:async which => { calls.push('sessions:' + which); return {w:remaining}; },
  });
  const run = async remaining => {
    calls.length = 0;
    let appWide = 0;
    const result = await phase86RecoveryEntry(['revoke'], {
      env:{...env,PMCP_PHASE86_RECOVERY_TOKEN:'synthetic-token',PMCP_PHASE86_RECOVERY_REQUIRED:'required'},
      makeIdentityRevoker:() => identity(remaining),
      makeRevoker:() => ({revoke:async () => { appWide++; return true; }}),
      wait:async ms => { calls.push('wait:' + ms); },
    });
    return {result, appWide};
  };
  const cleared = await run([]);
  assert.deepEqual(cleared,{result:{exitCode:0,message:'phase86-recovery-identity-revoked'},appWide:0});
  assert.deepEqual(calls,['identities','revoke_user','wait:75000','sessions:workflow']);
  // A PMCP session that survives the bound falls back to app-wide containment.
  const remaining = await run(['f'.repeat(64)]);
  assert.deepEqual(remaining,{result:{exitCode:0,message:'phase86-recovery-acknowledged'},appWide:1});
});
