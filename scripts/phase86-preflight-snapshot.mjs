import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {redirect} from '../tests/fixtures/phase86-client-wire.mjs';
import {account, workflowMailboxFingerprint} from './phase86-access-api.mjs';
import {Phase86CloudflareObservation} from './phase86-cloudflare-observation.mjs';

// Per-run approved preflight snapshot (record:
// phase-86-per-identity-revocation-2026-12-05.md#per-run-approved-preflight-snapshot--2026-12-05).
// The snapshot job reads Cloudflare with the read-only preflight token and
// shows the operator what it found, without email addresses. The operator's
// next phase86-live review approves it; the live job receives the active
// version and admitted fingerprints as its approved values.

// PMCP's three Access callbacks are fixed by configuration, not by the snapshot.
export const approvedCallbacks = Object.freeze([
  'https://dash.cloudflare.com/' + account + '/one/access-controls/ai-controls/mcp-server/oauth-callback/pmcp',
  'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback',
  redirect,
]);

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const gmailKeys = ['PMCP_GMAIL_ADDRESS', 'PMCP_GMAIL_APP_PASSWORD',
  'PMCP_PHASE86_GMAIL_ADDRESS', 'PMCP_PHASE86_GMAIL_APP_PASSWORD'];
const sameList = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  new Set(actual).size === actual.length && expected.every(value => actual.includes(value));

const admittedOf = observed => Array.isArray(observed?.mailboxFingerprints) &&
  observed.mailboxFingerprints.length > 0 && observed.mailboxFingerprints.every(v => fingerprint.test(v)) &&
  new Set(observed.mailboxFingerprints).size === observed.mailboxFingerprints.length
  ? [...observed.mailboxFingerprints].sort() : null;

// Every row the operator reads. ok:false flags it; the job then fails and the
// run stops before the second review.
export function snapshotRows(observed) {
  const admitted = admittedOf(observed);
  const workflowAdmitted = admitted?.includes(workflowMailboxFingerprint) === true;
  const deployed = typeof observed?.deployedOn === 'string' ? ', deployed ' + observed.deployedOn : '';
  return [
    {label:'Active Worker version', ok:uuid.test(observed?.activeVersion ?? ''),
      value:uuid.test(observed?.activeVersion ?? '') ? '`' + observed.activeVersion + '`' + deployed : 'unreadable'},
    {label:'Traffic on that version', ok:observed?.activeTraffic === 100,
      value:observed?.activeTraffic === 100 ? '100%' : 'split'},
    {label:'`PMCP_FREE_TIER_VERIFIED`', ok:observed?.freeTierVerified === 'false',
      value:observed?.freeTierVerified === 'false' ? '`false`' : 'not `false`'},
    {label:'Identities PMCP admits', ok:admitted !== null,
      value:admitted === null ? 'unreadable' : String(admitted.length)},
    {label:'Workflow identity is one of them', ok:workflowAdmitted, value:workflowAdmitted ? 'yes' : 'no'},
    {label:'No other Access application admits it', ok:observed?.workflowExclusive === true,
      value:observed?.workflowExclusive === true ? 'yes' : 'no'},
    {label:'Managed OAuth and dynamic registration', ok:observed?.managedOAuth === true && observed?.dynamicRegistration === true,
      value:observed?.managedOAuth === true && observed?.dynamicRegistration === true ? 'on' : 'not both on'},
    {label:'Any-localhost and any-loopback redirects', ok:observed?.allowAnyLocalhost === false && observed?.allowAnyLoopback === false,
      value:observed?.allowAnyLocalhost === false && observed?.allowAnyLoopback === false ? 'off' : 'not both off'},
    {label:'Identity provider', ok:observed?.identityProvider === 'onetimepin',
      value:observed?.identityProvider === 'onetimepin' ? 'one-time PIN only' : 'other'},
    {label:'Callbacks', ok:sameList(observed?.callbacks, approvedCallbacks),
      value:sameList(observed?.callbacks, approvedCallbacks) ? 'exactly the three approved' : 'differ from the approved three'},
    {label:'workers.dev and preview URLs', ok:observed?.workersDev === false && observed?.previewUrls === false,
      value:observed?.workersDev === false && observed?.previewUrls === false ? 'off' : 'not both off'},
  ];
}

export function snapshotSummary(observed, mode) {
  const rows = snapshotRows(observed);
  const flagged = rows.filter(row => !row.ok);
  const lines = [
    '## Phase 86 preflight snapshot (' + mode + ')', '',
    flagged.length === 0
      ? 'Nothing unexpected. Approving the next `phase86-live` review approves these values; the live runner stops if Cloudflare changes before sign-in or before the code exchange.'
      : '**' + flagged.length + ' unexpected value(s), flagged below.** The run stops here; there is nothing to approve.',
    '', '| Check | Found | |', '| --- | --- | --- |',
    ...rows.map(row => '| ' + row.label + ' | ' + row.value + ' | ' + (row.ok ? 'ok' : '**flagged**') + ' |'),
  ];
  const admitted = admittedOf(observed);
  if (admitted) {
    lines.push('', 'Admitted identity fingerprints (SHA-256 of each mailbox; the workflow identity is marked):', '',
      ...admitted.map(value => '- `' + value + '`' + (value === workflowMailboxFingerprint ? ' (workflow)' : '')));
  }
  return lines.join('\n') + '\n';
}

// Values for the live job; only written when nothing is flagged.
export function snapshotOutputs(observed) {
  return 'version=' + observed.activeVersion + '\nadmitted=' + admittedOf(observed).join(',') + '\n';
}

// The live runner's approved values: the snapshot passed on by the reviewed
// jobs, plus this commit and the fixed callbacks. Any malformed value throws.
export function approvedSnapshot(env) {
  const version = env?.PMCP_PHASE86_APPROVED_VERSION ?? '';
  const admitted = (env?.PMCP_PHASE86_APPROVED_ADMITTED ?? '').split(',');
  if (!uuid.test(version) || !sha.test(env.GITHUB_SHA ?? '') || !admitted.every(v => fingerprint.test(v)) ||
      new Set(admitted).size !== admitted.length || !admitted.includes(workflowMailboxFingerprint)) {
    throw Error('phase86-snapshot-rejected');
  }
  return {approved:true, main:env.GITHUB_SHA, activeVersion:version, mailboxFingerprint:workflowMailboxFingerprint,
    admittedMailboxes:admitted, callbacks:[...approvedCallbacks]};
}

export async function phase86Snapshot({env = process.env, observation, write = appendFile} = {}) {
  const mode = env.PMCP_PHASE86_MODE;
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_JOB !== 'snapshot' || env.RUNNER_OS !== 'Linux' ||
      env.GITHUB_REPOSITORY !== 'gunesis-game/pmcp' || env.GITHUB_REF !== 'refs/heads/main' ||
      !['signin', 'live'].includes(mode) || typeof env.GITHUB_STEP_SUMMARY !== 'string' ||
      typeof env.GITHUB_OUTPUT !== 'string' || Object.hasOwn(env, 'PMCP_PHASE86_RECOVERY_TOKEN') ||
      gmailKeys.some(key => Object.hasOwn(env, key))) {
    return {exitCode:2, message:'phase86-snapshot-context-rejected'};
  }
  let observed;
  try {
    observation ??= new Phase86CloudflareObservation({snapshot:true, readToken:env.PMCP_PHASE86_PREFLIGHT_TOKEN});
  } catch {
    return {exitCode:1, message:'phase86-snapshot-token-rejected'};
  } finally {
    delete env.PMCP_PHASE86_PREFLIGHT_TOKEN;
  }
  try {
    observed = await observation.read(AbortSignal.timeout(30000));
  } catch {
    await write(env.GITHUB_STEP_SUMMARY, '## Phase 86 preflight snapshot (' + mode + ')\n\n' +
      '**Cloudflare could not be read, or its state is outside what PMCP allows.** The run stops here.\n');
    return {exitCode:1, message:'phase86-snapshot-unavailable'};
  }
  await write(env.GITHUB_STEP_SUMMARY, snapshotSummary(observed, mode));
  if (snapshotRows(observed).some(row => !row.ok)) return {exitCode:1, message:'phase86-snapshot-flagged'};
  await write(env.GITHUB_OUTPUT, snapshotOutputs(observed));
  return {exitCode:0, message:'phase86-snapshot-ready'};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await phase86Snapshot();
  (result.exitCode === 0 ? console.log : console.error)(result.message);
  process.exitCode = result.exitCode;
}
