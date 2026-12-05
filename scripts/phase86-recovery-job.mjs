import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {Phase86RecoveryRevocation} from './phase86-recovery-revocation.mjs';
import {Phase86IdentityRevocation} from './phase86-identity-revocation.mjs';
import {workflowMailboxFingerprint} from './phase86-access-api.mjs';

const repository = 'gunesis-game/pmcp';
const target = {
  accountId:'2c1e8817191be535196115848daf074b',
  appId:'39aed661-78a9-4f2f-a85c-52d46b12dfc3',
};
const recoveryJob = 'Phase 86 independent recovery';
const controllerJob = 'Windows Phase 86 controller';
const armStep = 'Arm app-scoped recovery';
const watchStep = 'Observe controller completion';
const controllerStartWindowMs = 90_000;
const cleanStep = 'Confirm clean Phase 86 completion';
const tokenKey = 'PMCP_PHASE86_RECOVERY_TOKEN';
// Documented per-user revocation bound (1 minute) plus a fixed margin.
const identityClearanceMs = 75_000;
const gmailKeys = ['PMCP_GMAIL_ADDRESS', 'PMCP_GMAIL_APP_PASSWORD',
  'PMCP_PHASE86_GMAIL_ADDRESS', 'PMCP_PHASE86_GMAIL_APP_PASSWORD'];

function selected(jobs, name) {
  const matches = jobs.filter(job => job?.name === name);
  if (matches.length > 1) throw Error('duplicate-job');
  return matches[0];
}

function successfulStep(job, name) {
  const steps = job?.steps?.filter(step => step.name === name);
  return steps?.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === 'success';
}

export function recoveryGate(jobs, operation, now = Date.now()) {
  if (operation === 'wait-for-arm') {
    const job = selected(jobs, recoveryJob);
    // A completed or cancelled job cannot protect an upcoming issuance.
    if (job?.status === 'completed') return 'closed';
    if (job?.status !== 'in_progress' || !successfulStep(job, armStep)) return 'waiting';
    const watch = job.steps.filter(step => step.name === watchStep);
    if (watch.length !== 1 || watch[0].status !== 'in_progress') return 'waiting';
    const age = now - Date.parse(watch[0].started_at);
    return Number.isFinite(age) && age >= 0 && age <= controllerStartWindowMs ? 'armed' : 'closed';
  }

  const job = selected(jobs, controllerJob);
  if (job?.status !== 'completed') return 'waiting';
  if (job.conclusion === 'skipped' ||
      (job.conclusion === 'success' && successfulStep(job, cleanStep))) return 'clear';
  return 'required';
}

function contextAllows(env, operation) {
  const controller = operation === 'wait-for-arm';
  return env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_RUN_ATTEMPT === '1' && /^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID ?? '') &&
    ['signin', 'live'].includes(env.PMCP_PHASE86_RECOVERY_MODE) &&
    env.GITHUB_JOB === (controller ? 'live' : 'recovery') &&
    env.RUNNER_OS === (controller ? 'Windows' : 'Linux') &&
    (controller || !gmailKeys.some(key => Object.hasOwn(env, key))) &&
    (!['wait-for-arm', 'watch'].includes(operation) || !Object.hasOwn(env, tokenKey));
}

async function workflowJobs(env, deadline) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/actions/runs/' +
    env.GITHUB_RUN_ID + '/attempts/1/jobs?per_page=100', {
    signal:AbortSignal.any([deadline, AbortSignal.timeout(5000)]), redirect:'error', credentials:'omit',
    headers:{Authorization:'Bearer ' + env.GH_TOKEN, Accept:'application/vnd.github+json'},
  });
  if (!response.ok) throw Error('jobs-unavailable');
  const result = await response.json();
  if (!Array.isArray(result.jobs) || result.total_count !== result.jobs.length) throw Error('jobs-incomplete');
  return result.jobs;
}

async function observe(env, operation, readJobs) {
  if (typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0) throw Error('jobs-unavailable');
  // The independent runner stays available through the controller's job timeout.
  const deadline = AbortSignal.timeout(operation === 'wait-for-arm' ? 120000 : 420000);
  while (!deadline.aborted) {
    let state;
    try {
      state = recoveryGate(await readJobs(env, deadline), operation);
    } catch {
      if (deadline.aborted) break;
    }
    if (state && state !== 'waiting') return state;
    try { await delay(2000, undefined, {signal:deadline}); } catch { break; }
  }
  // Missing controller evidence is ambiguous in an already armed recovery job.
  // A controller waiting to arm must fail closed when it cannot prove readiness.
  return operation === 'watch' ? 'required' : 'closed';
}

// Per-identity S2 recovery: revoke only the workflow identity, then require its
// PMCP sessions to be gone after the documented bound. Any failure or
// remaining session returns false, and the caller falls back to app-wide containment.
export async function recoverIdentity(identity, {wait = ms => delay(ms)} = {}) {
  try {
    await identity.identities(AbortSignal.timeout(15000));
    await identity.revokeWorkflow(AbortSignal.timeout(30000));
    await wait(identityClearanceMs);
    const remaining = await identity.sessions('workflow', AbortSignal.timeout(30000));
    const lists = Object.values(remaining);
    return lists.length === 1 && lists[0].length === 0;
  } catch {
    return false;
  }
}

export async function phase86RecoveryEntry(args, {env = process.env, readJobs = workflowJobs,
  makeRevoker = configuration => new Phase86RecoveryRevocation(configuration),
  makeIdentityRevoker = configuration => new Phase86IdentityRevocation(configuration),
  wait, write = appendFile} = {}) {
  const [operation, ...extra] = args;
  if (extra.length || !['arm','wait-for-arm','watch','revoke'].includes(operation) ||
      !contextAllows(env, operation)) return {exitCode:2,message:'phase86-recovery-context-rejected'};

  try {
    if (operation === 'wait-for-arm' || operation === 'watch') {
      const state = await observe(env, operation, readJobs);
      if (operation === 'wait-for-arm') {
        if (state !== 'armed') throw Error('recovery-not-armed');
        return {exitCode:0,message:'phase86-recovery-armed'};
      }
      await write(env.GITHUB_OUTPUT, 'recovery=' + state + '\n', 'utf8');
      return {exitCode:0,message:'phase86-recovery-observation-complete'};
    }

    if (operation === 'revoke' && env.PMCP_PHASE86_RECOVERY_REQUIRED !== 'required') {
      return {exitCode:2,message:'phase86-recovery-context-rejected'};
    }
    const token = env[tokenKey];
    delete env[tokenKey];
    // Both boundaries validate the credential's configuration when arming.
    const identity = makeIdentityRevoker({token,approved:true,workflowFingerprint:workflowMailboxFingerprint});
    const revoker = makeRevoker({...target,token,approved:true});
    if (operation === 'arm') return {exitCode:0,message:'phase86-recovery-armed'};
    if (await recoverIdentity(identity, {wait})) return {exitCode:0,message:'phase86-recovery-identity-revoked'};
    // Containment: app-wide revocation signs out every identity.
    if (await revoker.revoke(AbortSignal.timeout(30000)) !== true) throw Error('recovery-unconfirmed');
    return {exitCode:0,message:'phase86-recovery-acknowledged'};
  } catch {
    return {exitCode:1,message:'phase86-recovery-unconfirmed'};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await phase86RecoveryEntry(process.argv.slice(2));
  (result.exitCode === 0 ? console.log : console.error)(result.message);
  process.exitCode = result.exitCode;
}
