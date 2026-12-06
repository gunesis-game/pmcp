import assert from 'node:assert/strict';
import {test} from 'node:test';
import {controllerEvidence, liveNote} from '../../scripts/e2e-oauth2/live-evidence.mjs';

const sha = 'a'.repeat(40);
const digest = 'd'.repeat(64);
const session = n => String(n).repeat(64);
const passing = () => ({mode:'live-composition', assertion:'gmail-email-claim', mcp:'mcp-calls-passed',
  client:{clientId:'client_ABC-123', authMethod:'none', grantTypes:['authorization_code', 'refresh_token']},
  evidence:{outcome:'simulated-pass', cleanup:true, destroyed:true,
    fingerprints:{access:'1'.repeat(32), refresh:'2'.repeat(32)},
    utc:{issued:Date.parse('2026-12-06T10:00:00.000Z'), revocationRequested:Date.parse('2026-12-06T10:00:20.500Z')},
    timing:{baseline:1.23456, identified:12.5, revocationRequested:20.5, revocationAcknowledged:3.2, firstRejection:15.1},
    baseline:'worker-admitted', refresh:'invalid_grant',
    probes:[[5, 'worker-admitted'], [15, 'access-rejected'], [30, 'access-rejected'], [60, 'access-rejected'],
      [90, 'access-rejected'], [120, 'access-rejected']].map(([offset, result]) => ({offset, result, dispatchedAfterRevocation:offset + 0.012}))}});
const recovery = {workflowBefore:session(1), issued:'confirmed', revoke:'acknowledged',
  othersBefore:JSON.stringify({[session(7)]:[session(8), session(9)]}), othersUnchanged:'true', watch:'clear', fallback:'skipped'};

test('a passing run projects every S6 field and marks the criteria observed, acceptance pending', () => {
  const controller = controllerEvidence({result:passing(), before:digest, after:digest, clockOffset:-1});
  const note = liveNote({sha, run:'123', attempt:'1', controller, recovery});
  for (const line of [
    'outcome: pass', 'mode: normal', 'run: https://github.com/gunesis-game/pmcp/actions/runs/123 (attempt 1)',
    'Gmail email claim (Access application token): gmail-email-claim',
    'MCP calls (tools/list, tools/call search_guide): mcp-calls-passed',
    'client: id client_ABC-123, auth none, grants authorization_code,refresh_token',
    'fingerprints (per-run HMAC-SHA256, truncated): access ' + '1'.repeat(32) + ', refresh ' + '2'.repeat(32),
    'utc: issued 2026-12-06T10:00:00.000Z, revocation requested 2026-12-06T10:00:20.500Z',
    'clock offset (runner minus GitHub API Date, whole seconds): -1',
    'timing after issuance (s): baseline 1.235, identified 12.5, revocation requested 20.5',
    'probe r+15s: access-rejected (dispatched r+15.012s)',
    'refresh: invalid_grant',
    'workflow sessions before issuance: 1 (' + '1'.repeat(16) + ')',
    'other identities before revoke: 1 identities, 2 sessions',
    'configuration digest (oauth_configuration + policies): before ' + digest + ', after ' + digest + ', unchanged true',
    'S1: observed', 'S2: not-exercised', 'S3: observed', 'S4: observed', 'S5: observed', 'non-interference: observed',
    'disclosure review: pending', 'live-acceptance: pending review',
  ]) assert.ok(note.split('\n').includes(line), line);
  // No identity fingerprint or full session fingerprint reaches the note.
  assert.ok(!note.includes(session(7)) && !note.includes(session(1)) && !note.includes(session(8).slice(0, 16)));
});

test('the recovery job\'s digests and a later attempt are recorded; free text in the new fields is not', () => {
  const tampered = JSON.stringify({...JSON.parse(controllerEvidence({result:passing()})), assertion:'x@gmail.com', mcp:'free text'});
  const other = 'e'.repeat(64);
  const note = liveNote({sha, run:'123', attempt:'2', mode:'s2-drill', controller:tampered,
    recovery:{...recovery, digestBefore:digest, digestAfter:other}});
  for (const line of ['mode: s2-drill', 'run: https://github.com/gunesis-game/pmcp/actions/runs/123 (attempt 2)',
    'Gmail email claim (Access application token): unexpected', 'MCP calls (tools/list, tools/call search_guide): unexpected',
    'configuration digest (oauth_configuration + policies): before ' + digest + ', after ' + other + ', unchanged false'])
    assert.ok(note.split('\n').includes(line), line);
  assert.ok(!note.includes('x@gmail.com') && !note.includes('free text'));
  assert.throws(() => liveNote({sha, run:'1', attempt:'1', mode:'live', controller:''}), /rejected/);
});

test('non-interference needs another identity with a session before the revoke', () => {
  const controller = controllerEvidence({result:passing(), before:digest, after:digest});
  const note = others => liveNote({sha, run:'123', attempt:'1', controller, recovery:{...recovery, othersBefore:others}}).split('\n');
  const none = note(JSON.stringify({[session(7)]:[]}));
  assert.ok(none.includes('other identities before revoke: 1 identities, 0 sessions'));
  assert.ok(none.includes('non-interference: not-observed (no other sessions)'));
  assert.ok(note('not-json').includes('non-interference: not-observed (no other sessions)'));
  assert.ok(liveNote({sha, run:'123', attempt:'1', controller, recovery:{...recovery, othersUnchanged:'false'}})
    .split('\n').includes('non-interference: not-observed'));
});

test('S2 is observed only when an ambiguous issuance was cleared by the recovery runner', () => {
  const ambiguous = {mode:'live-composition', client:passing().client,
    evidence:{outcome:'failed', failure:'ambiguous-issuance', cleanup:false, destroyed:true, probes:[]}};
  const controller = controllerEvidence({result:ambiguous, before:digest, after:digest});
  const lines = (s2, s2Before, drill) => liveNote({sha, run:'123', attempt:'1', controller,
    recovery:{...recovery, issued:'not-requested', revoke:'not-requested', watch:'required', fallback:'success', s2, s2Before}, drill}).split('\n');
  const drilled = lines('cleared', '1', 'ambiguous-issuance');
  for (const line of ['outcome: failed (ambiguous-issuance)', 'drill: ambiguous-issuance (exchanged grant discarded unused)',
    'S2 recovery (recovery runner): cleared, workflow sessions before revoke_user 1', 'S2: observed (induced by the drill)',
    'cleanup: controller revocation false, browser destruction true, recovery watch required, independent fallback revoke success']) {
    assert.ok(drilled.includes(line), line);
  }
  assert.ok(lines('cleared', '2').includes('S2: observed'));
  assert.ok(lines('cleared', '0').includes('S2: not-observed (no session to clear)'));
  assert.ok(lines('containment', '1').includes('S2: exercised, not cleared (containment)'));
  assert.ok(lines('cleared', 'x').includes('S2 recovery (recovery runner): cleared, workflow sessions before revoke_user not-observed'));
  // A clean run never exercises S2, whatever the recovery outputs claim.
  const clean = liveNote({sha, run:'123', attempt:'1', controller:controllerEvidence({result:passing(), before:digest, after:digest}),
    recovery:{...recovery, s2:'cleared', s2Before:'1'}}).split('\n');
  assert.ok(clean.includes('S2: not-exercised') && clean.includes('drill: none'));
});

test('free text from a boundary, a client or a tampered output never reaches the note', () => {
  const result = passing();
  result.client.clientId = 'e2e.fixture@gmail.com';
  result.evidence.outcome = 'failed';
  result.evidence.failure = 'Bearer secret-token';
  result.evidence.baseline = '<script>';
  result.evidence.probes[0].result = 'token=abc';
  const controller = controllerEvidence({result, before:'x', after:digest, clockOffset:99999});
  const note = liveNote({sha, run:'123', attempt:'1', controller, recovery:{...recovery, issued:'maybe',
    othersBefore:'{"a@b.c":[]}', workflowBefore:'secret'}});
  for (const text of ['@', 'Bearer', 'secret', '<script>', 'token=']) assert.ok(!note.includes(text), text);
  assert.ok(note.includes('outcome: failed (other)'));
  assert.ok(note.includes('client: id unrecognised-format'));
  assert.ok(note.includes('probe r+5s: unexpected'));
  assert.ok(note.includes('unchanged not-observed'));

  const tampered = JSON.stringify({...JSON.parse(controller), failure:'mailbox@gmail.com', client:{id:'@', authMethod:'x'},
    probes:[{offset:5, result:'free text', dispatched:'x'}]});
  const second = liveNote({sha, run:'123', attempt:'1', controller:tampered});
  assert.ok(!second.includes('@') && !second.includes('free text'));
});

test('a missing or failed run is recorded with fixed placeholders and no criterion observed', () => {
  const note = liveNote({sha, run:'9', attempt:'1', controller:''});
  assert.ok(note.includes('outcome: not-observed'));
  for (const s of ['S1', 'S3', 'S4', 'S5']) assert.ok(note.includes(s + ': not-observed'), s);
  const failed = passing();
  failed.evidence.outcome = 'failed';
  failed.evidence.failure = 'ambiguous-refresh';
  delete failed.evidence.refresh;
  const projected = liveNote({sha, run:'9', attempt:'1', controller:controllerEvidence({result:failed})});
  assert.ok(projected.includes('S2: exercised, not cleared (not-observed)'));
  assert.ok(projected.includes('S5: not-observed'));
  // A rejection after 60 s, or an admission after rejection, is not S4.
  const late = passing();
  late.evidence.probes = late.evidence.probes.map(p => ({...p, result:p.offset < 90 ? 'worker-admitted' : 'access-rejected'}));
  assert.ok(liveNote({sha, run:'9', attempt:'1', controller:controllerEvidence({result:late})}).includes('S4: not-observed'));
  assert.throws(() => liveNote({sha, run:'9', attempt:'0', controller:''}), {message:'e2e-oauth2-live-note-rejected'});
  assert.throws(() => liveNote({sha:'main', run:'9', attempt:'1', controller:''}), {message:'e2e-oauth2-live-note-rejected'});
});
