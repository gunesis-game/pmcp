import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {Phase86RecoveryRevocation} from './phase86-recovery-revocation.mjs';
import {Phase86IdentityRevocation} from './phase86-identity-revocation.mjs';
import {workflowMailboxFingerprint} from './phase86-access-api.mjs';
import {repository, requested, requests} from './phase86-revocation-channel.mjs';

const target = {
  accountId:'2c1e8817191be535196115848daf074b',
  appId:'39aed661-78a9-4f2f-a85c-52d46b12dfc3',
};
const recoveryJob = 'Phase 86 independent recovery';
// The first watcher after arming; its runway bounds the controller's start.
const firstWatchStep = requests.issued.step;
const controllerJob = 'Windows Phase 86 controller';
const armStep = 'Arm app-scoped recovery';
const controllerStartWindowMs = 90_000;
const cleanStep = 'Confirm clean Phase 86 completion';
const policyTokenKey = 'PMCP_PHASE86_PREFLIGHT_TOKEN';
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
    const watch = job.steps.filter(step => step.name === firstWatchStep);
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
    (!['wait-for-arm', 'watch'].includes(operation) || (!Object.hasOwn(env, tokenKey) && !Object.hasOwn(env, policyTokenKey))) &&
    (!['arm', ...requestOperations].includes(operation) || /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? ''));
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

async function commitStatuses(env, deadline) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/commits/' +
    env.GITHUB_SHA + '/statuses?per_page=100', {
    signal:AbortSignal.any([deadline, AbortSignal.timeout(5000)]), redirect:'error', credentials:'omit',
    headers:{Authorization:'Bearer ' + env.GH_TOKEN, Accept:'application/vnd.github+json'},
  });
  if (!response.ok) throw Error('statuses-unavailable');
  return response.json();
}

// Waits for this run's controller request of the given kind. Statuses are read
// every 500 ms, the controller job every 4 s (GITHUB_TOKEN request budget).
// 'controller-done' means the controller ended without asking.
async function awaitRequest(env, kind, readJobs, readStatuses, pause) {
  if (typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0) throw Error('jobs-unavailable');
  const deadline = AbortSignal.timeout(300000);
  for (let round = 0; !deadline.aborted; round++) {
    try {
      if (requested(await readStatuses(env, deadline), kind, env.GITHUB_RUN_ID)) return 'requested';
      if (round % 8 === 0 && recoveryGate(await readJobs(env, deadline), 'watch') !== 'waiting') {
        return 'controller-done';
      }
    } catch {
      if (deadline.aborted) break;
    }
    try { await pause(500, deadline); } catch { break; }
  }
  throw Error('request-unavailable');
}

// A signin run never requests S1 or S3. Its first request step only holds the
// arming position the controller waits for, until the controller ends or the
// request window closes; the watch step then decides whether to revoke. Never throws.
async function holdForSignin(env, readJobs, pause) {
  const deadline = AbortSignal.timeout(300000);
  for (let round = 0; !deadline.aborted; round++) {
    try {
      if (recoveryGate(await readJobs(env, deadline), 'watch') !== 'waiting') return;
    } catch {}
    try { await pause(4000, deadline); } catch { return; }
  }
}

const fingerprintList = value => {
  const list = value === '' ? [] : String(value ?? '').split(',');
  if (value === undefined || !list.every(item => /^[a-f0-9]{64}$/.test(item))) throw Error('before-state');
  return list;
};

// Non-interference (option (a)): every session another admitted identity held
// before the revocation is still listed afterwards; new sessions are allowed.
export function othersSurvived(before, after) {
  const ids = Object.keys(before);
  return ids.length > 0 && ids.length === Object.keys(after).length &&
    ids.every(id => Array.isArray(after[id]) && before[id].every(session => after[id].includes(session)));
}

async function observe(env, operation, readJobs) {
  if (typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0) throw Error('jobs-unavailable');
  // The watch outlasts the controller's own budgets after revocation (refresh
  // at revocation + 180 s, 30 s request). A controller still running when it
  // ends is unconfirmed, and recovery revokes independently.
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

// Per-identity S2 recovery: count the workflow identity's PMCP sessions, call
// revoke_user once for it, then require its sessions to be gone after the
// documented bound. No retries. Any failure or remaining session returns
// cleared false, and the caller falls back to app-wide containment.
export async function recoverIdentity(identity, {wait = ms => delay(ms)} = {}) {
  let before = null;
  try {
    await identity.identities(AbortSignal.timeout(15000));
    const [listed] = Object.values(await identity.sessions('workflow', AbortSignal.timeout(30000)));
    if (Array.isArray(listed)) before = listed.length;
  } catch {}
  try {
    await identity.revokeWorkflow(AbortSignal.timeout(30000));
    await wait(identityClearanceMs);
    const remaining = await identity.sessions('workflow', AbortSignal.timeout(30000));
    const lists = Object.values(remaining);
    return {cleared:lists.length === 1 && lists[0].length === 0, before};
  } catch {
    return {cleared:false, before};
  }
}

const requestOperations = ['observe-issued', 'revoke-workflow', 'confirm-others'];

export async function phase86RecoveryEntry(args, {env = process.env, readJobs = workflowJobs,
  readStatuses = commitStatuses, pause = (ms, signal) => delay(ms, undefined, {signal}),
  makeRevoker = configuration => new Phase86RecoveryRevocation(configuration),
  makeIdentityRevoker = configuration => new Phase86IdentityRevocation(configuration),
  wait, write = appendFile} = {}) {
  const [operation, ...extra] = args;
  if (extra.length || !['arm','wait-for-arm','watch','revoke',...requestOperations].includes(operation) ||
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
    const policyToken = env[policyTokenKey];
    delete env[tokenKey];
    delete env[policyTokenKey];
    // Both boundaries validate the credential's configuration when arming.
    const identity = makeIdentityRevoker({token,policyToken,approved:true,workflowFingerprint:workflowMailboxFingerprint});
    const revoker = makeRevoker({...target,token,approved:true});
    const output = text => write(env.GITHUB_OUTPUT, text, 'utf8');
    if (operation === 'arm') {
      await identity.identities(AbortSignal.timeout(15000));
      // S1 baseline for a live run: the workflow identity's PMCP sessions before issuance.
      if (env.PMCP_PHASE86_RECOVERY_MODE === 'live') {
        const [before] = Object.values(await identity.sessions('workflow', AbortSignal.timeout(30000)));
        await output('workflow_before=' + before.join(',') + '\n');
      }
      return {exitCode:0,message:'phase86-recovery-armed'};
    }
    if (operation === 'observe-issued' || operation === 'revoke-workflow') {
      const kind = operation === 'observe-issued' ? 'issued' : 'revoke';
      if (env.PMCP_PHASE86_RECOVERY_MODE === 'signin') {
        if (operation === 'observe-issued') await holdForSignin(env, readJobs, pause);
        await output(kind + '=not-requested\n');
        return {exitCode:0,message:'phase86-recovery-not-requested'};
      }
      const before = kind === 'issued' ? fingerprintList(env.PMCP_PHASE86_WORKFLOW_BEFORE) : null;
      // Resolve identities first so the request is served with one call.
      await identity.identities(AbortSignal.timeout(15000));
      if (await awaitRequest(env, kind, readJobs, readStatuses, pause) === 'controller-done') {
        await output(kind + '=not-requested\n');
        return {exitCode:0,message:'phase86-recovery-not-requested'};
      }
      if (kind === 'revoke') {
        await identity.revokeWorkflow(AbortSignal.timeout(30000));
        await output('revoke=acknowledged\n');
        return {exitCode:0,message:'phase86-recovery-identity-revoked'};
      }
      // S1: a new PMCP session for the workflow identity, and the other
      // identities' sessions recorded as the non-interference baseline.
      const [now] = Object.values(await identity.sessions('workflow', AbortSignal.timeout(30000)));
      const others = await identity.sessions('others', AbortSignal.timeout(30000));
      if (!now.some(session => !before.includes(session))) throw Error('no-issued-session');
      await output('issued=confirmed\nothers_before=' + JSON.stringify(others) + '\n');
      return {exitCode:0,message:'phase86-recovery-issued-session-confirmed'};
    }
    if (operation === 'confirm-others') {
      const before = JSON.parse(env.PMCP_PHASE86_OTHERS_BEFORE ?? '');
      await identity.identities(AbortSignal.timeout(15000));
      const after = await identity.sessions('others', AbortSignal.timeout(30000));
      const survived = othersSurvived(before, after);
      await output('others_unchanged=' + survived + '\n');
      if (!survived) throw Error('interference');
      return {exitCode:0,message:'phase86-recovery-others-unchanged'};
    }
    // S2 evidence: fixed values only; writing it never blocks containment.
    const s2 = await recoverIdentity(identity, {wait});
    try {
      await output('s2=' + (s2.cleared ? 'cleared' : 'containment') + '\ns2_before=' +
        (Number.isSafeInteger(s2.before) ? s2.before : 'not-observed') + '\n');
    } catch {}
    if (s2.cleared) return {exitCode:0,message:'phase86-recovery-identity-revoked'};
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
