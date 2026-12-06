import {execFile} from 'node:child_process';
import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {cloudflare, loadConfig} from '../cicd/cloudflare-api.mjs';
import {botFight} from '../cicd/deploy.mjs';
import {Phase86IdentityRevocation} from '../phase86-identity-revocation.mjs';
import {Phase86RecoveryRevocation} from '../phase86-recovery-revocation.mjs';
import {commitStatuses, controllerJob, jobNamed, requested, runJobs, runOf} from './channel.mjs';
import {preflightFailures, readStage, stageFacts} from './preflight.mjs';
import {stage} from './stage.mjs';

// The Linux side of one e2e-oauth2 run (#24 step 5). Holds the run's
// Cloudflare token (CLOUDFLARE_API_TOKEN, minted per job from the master
// token); the Windows controller never does. Operations, one per workflow step:
//   arm                 wait out the per-user revocation bound, add the test
//                       identity to the stage's Allow policy, turn
//                       Bot Fight Mode off, output the application id and audience
//   before              S1 baseline: the test identity's sessions before sign-in
//   serve <kind>        answer one controller request (preflight-signin,
//                       preflight-exchange, issued, revoke); the step's outcome is the answer
//   watch               wait for the controller to end: clear or required
//   confirm-others      non-interference: other identities' sessions survived
//   fallback            S2: revoke_user once and confirm, else app-wide containment
//   after               the configuration digest after the run (S6)
// Ending the temporary settings is the final job's (cloudflare-config.mjs restore).

const cleanStep = 'Confirm clean completion';
export const identityClearanceMs = 75_000;   // documented per-user revocation bound plus a margin
// The controller must start within this window of the recovery job starting to
// serve, so the serve step keeps most of its 300-second request window.
const controllerStartWindowMs = 180_000;
const execute = promisify(execFile);

export function controllerState(jobs, mode) {
  const job = jobNamed(jobs, controllerJob(mode));
  if (job?.status !== 'completed') return 'waiting';
  const clean = job.steps?.filter(step => step.name === cleanStep) ?? [];
  if (job.conclusion === 'skipped' || (job.conclusion === 'success' && clean.length === 1 &&
      clean[0].status === 'completed' && clean[0].conclusion === 'success')) return 'clear';
  return 'required';
}

// Non-interference: every session another admitted identity held before the
// revocation is still listed afterwards; new sessions are allowed.
export function othersSurvived(before, after) {
  const ids = Object.keys(before);
  return ids.length > 0 && ids.length === Object.keys(after).length &&
    ids.every(id => Array.isArray(after[id]) && before[id].every(session => after[id].includes(session)));
}

// Waits for this run's controller request of the given kind, or for the
// controller to end without asking ('controller-done').
async function awaitRequest(run, kind, {readStatuses = commitStatuses, readJobs = runJobs, pause = delay} = {}) {
  const deadline = AbortSignal.timeout(300000);
  for (let round = 0; !deadline.aborted; round++) {
    try {
      if (requested(await readStatuses(run, deadline), run, kind)) return 'requested';
      if (round % 8 === 0 && controllerState(await readJobs(run, deadline), run.mode) !== 'waiting') return 'controller-done';
    } catch {
      if (deadline.aborted) break;
    }
    try { await pause(500, undefined, {signal:deadline}); } catch { break; }
  }
  throw Error('request-unavailable');
}

async function ciNote(commit) {
  await execute('git', ['fetch', '--no-tags', 'origin', 'refs/notes/ci-evidence:refs/notes/ci-evidence'], {timeout:30000});
  return (await execute('git', ['notes', '--ref=ci-evidence', 'show', commit], {timeout:15000, maxBuffer:1 << 20})).stdout.replace(/\r?\n$/, '');
}

async function addTestIdentity(api) {
  const policies = await api.list(`/accounts/${stage.account}/access/policies`);
  const policy = policies.find(p => p.name === stage.policy);
  if (!policy) throw Error(`no Allow policy ${stage.policy}`);
  const include = policy.include ?? [];
  if (include.some(rule => rule.email?.email === stage.testIdentity)) return 'already admitted';
  await api.put(`/accounts/${stage.account}/access/policies/${policy.id}`, {name:policy.name, decision:policy.decision,
    include:[...include, {email:{email:stage.testIdentity}}], exclude:policy.exclude ?? [], require:policy.require ?? []});
  return 'admitted';
}

export async function recoveryEntry([operation, kind, ...extra], {env = process.env, write = appendFile, wait} = {}) {
  const output = text => write(env.GITHUB_OUTPUT, text, 'utf8');
  const run = runOf(env, env.PMCP_E2E_MODE);
  const token = env.CLOUDFLARE_API_TOKEN;
  if (extra.length || typeof token !== 'string' || !token) throw Error('e2e-oauth2-recovery-rejected');
  const api = cloudflare(token);
  const config = loadConfig();
  const appId = env.PMCP_E2E_APP_ID;
  const identity = () => new Phase86IdentityRevocation({token, appId, approved:true, workflowFingerprint:stage.testFingerprint});

  if (operation === 'arm') {
    // The previous run's cleanup revoked the test identity's sessions. A sign-in
    // inside the revocation bound lost its new session within two seconds
    // (S2 drill, CI run 47663270063: login 58 s after revoke_user), so no
    // sign-in starts before the bound has passed.
    await (wait ?? (ms => delay(ms)))(identityClearanceMs);
    console.log(`Test identity: ${await addTestIdentity(api)}`);
    await botFight(api, config, false);
    const facts = stageFacts(await readStage(api, stage));
    await output(`app_id=${facts.appId}\naudience=${facts.audience}\n`);
    return 'armed';
  }
  if (operation === 'before') {
    const boundary = identity();
    await boundary.identities(AbortSignal.timeout(15000));
    const [before] = Object.values(await boundary.sessions('workflow', AbortSignal.timeout(30000)));
    await output('workflow_before=' + before.join(',') + '\n');
    return 'recorded';
  }
  if (operation === 'serve') {
    if (await awaitRequest(run, kind) === 'controller-done') {
      await output(`${kind}=not-requested\n`);
      return 'not-requested';
    }
    if (kind === 'preflight-signin' || kind === 'preflight-exchange') {
      const observed = await readStage(api, stage, {ciNote:() => ciNote(run.commit)});
      const failures = preflightFailures(observed, {config, stage, commit:run.commit});
      if (failures.length) throw Error('preflight refused: ' + failures.join(', '));
      if (kind === 'preflight-signin') await output('digest_before=' + stageFacts(observed).digest + '\n');
      return 'preflight passed';
    }
    const boundary = identity();
    await boundary.identities(AbortSignal.timeout(15000));
    if (kind === 'revoke') {
      await boundary.revokeWorkflow(AbortSignal.timeout(30000));
      await output('revoke=acknowledged\n');
      return 'test identity revoked';
    }
    if (kind === 'issued') {
      // S1: a new session for the test identity; the others' sessions are the
      // non-interference baseline.
      const before = (env.PMCP_E2E_WORKFLOW_BEFORE ?? '') === '' ? [] : env.PMCP_E2E_WORKFLOW_BEFORE.split(',');
      const [now] = Object.values(await boundary.sessions('workflow', AbortSignal.timeout(30000)));
      const others = await boundary.sessions('others', AbortSignal.timeout(30000));
      if (!now.some(session => !before.includes(session))) throw Error('no issued session');
      await output('issued=confirmed\nothers_before=' + JSON.stringify(others) + '\n');
      return 'issued session confirmed';
    }
    throw Error('unknown request');
  }
  if (operation === 'watch') {
    const deadline = AbortSignal.timeout(420000);
    let state = 'required';
    while (!deadline.aborted) {
      try {
        const current = controllerState(await runJobs(run, deadline), run.mode);
        if (current !== 'waiting') { state = current; break; }
      } catch {}
      try { await delay(2000, undefined, {signal:deadline}); } catch { break; }
    }
    await output('recovery=' + state + '\n');
    return state;
  }
  if (operation === 'confirm-others') {
    const before = JSON.parse(env.PMCP_E2E_OTHERS_BEFORE ?? '');
    const boundary = identity();
    await boundary.identities(AbortSignal.timeout(15000));
    const survived = othersSurvived(before, await boundary.sessions('others', AbortSignal.timeout(30000)));
    await output('others_unchanged=' + survived + '\n');
    if (!survived) throw Error('interference');
    return 'others unchanged';
  }
  if (operation === 'fallback') {
    // S2: count the test identity's sessions, revoke_user once, then require
    // none after the documented bound. No retries; otherwise containment.
    const boundary = identity();
    let before = null, cleared = false;
    try {
      await boundary.identities(AbortSignal.timeout(15000));
      const [listed] = Object.values(await boundary.sessions('workflow', AbortSignal.timeout(30000)));
      if (Array.isArray(listed)) before = listed.length;
    } catch {}
    try {
      await boundary.revokeWorkflow(AbortSignal.timeout(30000));
      await (wait ?? (ms => delay(ms)))(identityClearanceMs);
      const lists = Object.values(await boundary.sessions('workflow', AbortSignal.timeout(30000)));
      cleared = lists.length === 1 && lists[0].length === 0;
    } catch {}
    try { await output('s2=' + (cleared ? 'cleared' : 'containment') + '\ns2_before=' + (Number.isSafeInteger(before) ? before : 'not-observed') + '\n'); } catch {}
    if (cleared) return 'S2 cleared';
    // Containment: app-wide revocation signs out every identity of the application.
    const revoker = new Phase86RecoveryRevocation({accountId:stage.account, appId, token, approved:true});
    if (await revoker.revoke(AbortSignal.timeout(30000)) !== true) throw Error('containment unconfirmed');
    return 'containment';
  }
  if (operation === 'after') {
    await output('digest_after=' + stageFacts(await readStage(api, stage)).digest + '\n');
    return 'read';
  }
  throw Error('usage: recovery.mjs arm|before|serve <kind>|watch|confirm-others|fallback|after');
}

// For the controller's wait-for-arm: the recovery job's first serve step must
// be running and recent, so a sign-in never starts without its recovery.
export function recoveryArmed(jobs, recoveryName, firstStep, now = Date.now()) {
  const job = jobNamed(jobs, recoveryName);
  if (job?.status === 'completed') return 'closed';
  const watch = job?.steps?.filter(step => step.name === firstStep) ?? [];
  if (job?.status !== 'in_progress' || watch.length !== 1 || watch[0].status !== 'in_progress') return 'waiting';
  const age = now - Date.parse(watch[0].started_at);
  return Number.isFinite(age) && age >= 0 && age <= controllerStartWindowMs ? 'armed' : 'closed';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  recoveryEntry(process.argv.slice(2)).then(message => console.log(message),
    error => { console.error(`::error::${error.message}`); process.exit(1); });
}
