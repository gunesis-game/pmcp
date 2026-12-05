import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workflowMailboxFingerprint} from '../../scripts/phase86-access-api.mjs';
import {approvedCallbacks, approvedSnapshot, phase86Snapshot, snapshotRows, snapshotSummary}
  from '../../scripts/phase86-preflight-snapshot.mjs';

const version = '11111111-2222-4333-8444-555555555555';
const other = 'c'.repeat(64);
const observed = () => ({activeVersion:version, activeTraffic:100, freeTierVerified:'false',
  securityGateClosed:true, activationGateClosed:true, managedOAuth:true, dynamicRegistration:true,
  allowAnyLocalhost:false, allowAnyLoopback:false, accountMembersOnly:false, identityProvider:'onetimepin',
  mailboxFingerprints:[workflowMailboxFingerprint, other], workflowExclusive:true,
  callbacks:[...approvedCallbacks].reverse(), workersDev:false, previewUrls:false, deployedOn:'2026-12-05T10:00:00.123Z'});
const env = () => ({GITHUB_ACTIONS:'true', GITHUB_JOB:'snapshot', RUNNER_OS:'Linux', GITHUB_REPOSITORY:'gunesis-game/pmcp',
  GITHUB_REF:'refs/heads/main', PMCP_PHASE86_MODE:'live', GITHUB_STEP_SUMMARY:'summary', GITHUB_OUTPUT:'output',
  PMCP_PHASE86_PREFLIGHT_TOKEN:'fixture-token-' + 'a'.repeat(32)});

function files() {
  const written = {summary:'', output:''};
  return {written, write:async (path, text) => { written[path] += text; }};
}

test('a clean snapshot is summarised without addresses and passed on as the approved values', async () => {
  const {written, write} = files();
  const e = env();
  const result = await phase86Snapshot({env:e, write, observation:{read:async signal => {
    assert.ok(signal instanceof AbortSignal);
    return observed();
  }}});
  assert.deepEqual(result, {exitCode:0, message:'phase86-snapshot-ready'});
  assert.equal(Object.hasOwn(e, 'PMCP_PHASE86_PREFLIGHT_TOKEN'), false);
  assert.match(written.summary, /Nothing unexpected/);
  assert.match(written.summary, new RegExp('`' + version + '`, deployed 2026-12-05T10:00:00.123Z'));
  assert.ok(written.summary.includes('- `' + workflowMailboxFingerprint + '` (workflow)'));
  assert.doesNotMatch(written.summary, /@|flagged\*\*/);
  const sorted = [workflowMailboxFingerprint, other].sort();
  assert.equal(written.output, 'version=' + version + '\nadmitted=' + sorted.join(',') + '\n');

  // The live runner turns those outputs into the preflight's approved values.
  const approved = approvedSnapshot({GITHUB_SHA:'a'.repeat(40), PMCP_PHASE86_APPROVED_VERSION:version,
    PMCP_PHASE86_APPROVED_ADMITTED:sorted.join(',')});
  assert.deepEqual(approved.admittedMailboxes, sorted);
  assert.equal(approved.mailboxFingerprint, workflowMailboxFingerprint);
  assert.deepEqual(approved.callbacks, [...approvedCallbacks]);
});

test('anything unexpected is flagged, fails the job and passes nothing on', async () => {
  const drift = {activeTraffic:50, freeTierVerified:'true', mailboxFingerprints:[other], workflowExclusive:false,
    managedOAuth:false, allowAnyLoopback:true, identityProvider:'google', callbacks:approvedCallbacks.slice(0, 2),
    previewUrls:true, activeVersion:'latest'};
  for (const [key, value] of Object.entries(drift)) {
    const {written, write} = files();
    const result = await phase86Snapshot({env:env(), write, observation:{read:async () => ({...observed(), [key]:value})}});
    assert.deepEqual(result, {exitCode:1, message:'phase86-snapshot-flagged'}, key);
    assert.match(written.summary, /unexpected value\(s\)/, key);
    assert.equal(written.output, '', key);
  }
  assert.equal(snapshotRows(observed()).every(row => row.ok), true);
});

test('an unreadable Cloudflare state stops the run with a fixed message', async () => {
  const {written, write} = files();
  const result = await phase86Snapshot({env:env(), write, observation:{read:async () => { throw Error('private body'); }}});
  assert.deepEqual(result, {exitCode:1, message:'phase86-snapshot-unavailable'});
  assert.doesNotMatch(written.summary, /private/);
  assert.equal(written.output, '');
});

test('runs only as the Linux snapshot job of a signin or live run, without other credentials', async () => {
  for (const patch of [{GITHUB_JOB:'live'}, {RUNNER_OS:'Windows'}, {PMCP_PHASE86_MODE:'dry'},
    {GITHUB_REF:'refs/heads/other'}, {PMCP_PHASE86_RECOVERY_TOKEN:'x'}, {PMCP_GMAIL_APP_PASSWORD:'x'}]) {
    const result = await phase86Snapshot({env:{...env(), ...patch}, write:() => assert.fail(),
      observation:{read:() => assert.fail()}});
    assert.deepEqual(result, {exitCode:2, message:'phase86-snapshot-context-rejected'});
  }
  const e = {...env(), PMCP_PHASE86_PREFLIGHT_TOKEN:'bad token'};
  assert.deepEqual(await phase86Snapshot({env:e, write:() => assert.fail()}),
    {exitCode:1, message:'phase86-snapshot-token-rejected'});
  assert.equal(Object.hasOwn(e, 'PMCP_PHASE86_PREFLIGHT_TOKEN'), false);
});

test('approved values refuse a malformed snapshot or one without the workflow identity', () => {
  const base = {GITHUB_SHA:'a'.repeat(40), PMCP_PHASE86_APPROVED_VERSION:version,
    PMCP_PHASE86_APPROVED_ADMITTED:workflowMailboxFingerprint};
  assert.equal(approvedSnapshot(base).activeVersion, version);
  for (const patch of [{PMCP_PHASE86_APPROVED_VERSION:''}, {PMCP_PHASE86_APPROVED_ADMITTED:other},
    {PMCP_PHASE86_APPROVED_ADMITTED:workflowMailboxFingerprint + ',' + workflowMailboxFingerprint},
    {PMCP_PHASE86_APPROVED_ADMITTED:workflowMailboxFingerprint + ','}, {GITHUB_SHA:'main'}]) {
    assert.throws(() => approvedSnapshot({...base, ...patch}), {message:'phase86-snapshot-rejected'});
  }
});

test('the summary shows a missing deployment time as absent, never as raw text', () => {
  const text = snapshotSummary({...observed(), deployedOn:null}, 'signin');
  assert.match(text, /^## Phase 86 preflight snapshot \(signin\)/);
  assert.ok(text.includes('`' + version + '` |'));
});
