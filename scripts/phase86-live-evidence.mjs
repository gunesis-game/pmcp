import {pathToFileURL} from 'node:url';
import {failureCodes} from '../tests/fixtures/phase86-controller.mjs';

// S6 reduced evidence (records: phase-86-89-oauth-revocation.md, S6 reduced
// evidence record; phase-86-per-identity-revocation-2026-12-05.md, S6).
// The repository is public, so every field is an allowlisted value: fixed
// words, hex fingerprints, numbers, timestamps. No address, credential,
// header, IP, raw configuration or provider text can pass. Unknown or
// malformed input becomes a fixed placeholder, never the input itself.
// Acceptance is decided only at the agent's review; the note says so.

const offsets = [5, 15, 30, 60, 90, 120];
const hex = n => value => typeof value === 'string' && new RegExp('^[a-f0-9]{' + n + '}$').test(value);
const hex32 = hex(32);
const hex64 = hex(64);
const pick = (value, allowed, otherwise) => allowed.includes(value) ? value : otherwise;
const seconds = value => Number.isFinite(value) && value >= 0 && value < 3600 ? Math.round(value * 1000) / 1000 : null;
const iso = value => Number.isSafeInteger(value) && value > 0 ? new Date(value).toISOString() : null;

// Windows controller: executePhase86's result, the configuration digests read
// before sign-in and after the run, and the clock offset. Returns compact JSON.
export function controllerEvidence({result, before, after, clockOffset}) {
  const e = result?.evidence ?? {};
  const client = result?.client;
  const probes = offsets.map(offset => {
    const probe = Array.isArray(e.probes) ? e.probes.find(p => p?.offset === offset) : undefined;
    return {offset, result:probe ? pick(probe.result, ['access-rejected', 'worker-admitted'], 'unexpected') : 'not-observed',
      dispatched:probe ? seconds(probe.dispatchedAfterRevocation) : null};
  });
  return JSON.stringify({
    v:1,
    outcome:e.outcome === 'simulated-pass' && e.cleanup === true && e.destroyed === true ? 'pass' : 'failed',
    failure:e.outcome === 'simulated-pass' ? null : pick(e.failure, failureCodes, 'other'),
    client:client ? {
      id:typeof client.clientId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(client.clientId) ? client.clientId : 'unrecognised-format',
      authMethod:pick(client.authMethod, ['none'], 'other'),
      grantTypes:Array.isArray(client.grantTypes) && client.grantTypes.join(',') === 'authorization_code,refresh_token'
        ? 'authorization_code,refresh_token' : 'other',
    } : null,
    fingerprints:{access:hex32(e.fingerprints?.access) ? e.fingerprints.access : null,
      refresh:hex32(e.fingerprints?.refresh) ? e.fingerprints.refresh : null},
    utc:{issued:iso(e.utc?.issued), revocationRequested:iso(e.utc?.revocationRequested)},
    clockOffset:Number.isSafeInteger(clockOffset) && Math.abs(clockOffset) <= 3600 ? clockOffset : null,
    timing:Object.fromEntries(['baseline', 'identified', 'revocationRequested', 'revocationAcknowledged', 'firstRejection']
      .map(key => [key, seconds(e.timing?.[key])])),
    baseline:e.baseline === undefined ? 'not-observed' : pick(e.baseline, ['worker-admitted', 'access-rejected'], 'unexpected'),
    probes,
    refresh:e.refresh === undefined ? 'not-observed' : pick(e.refresh, ['invalid_grant'], 'unexpected'),
    cleanup:{revocation:e.cleanup === true, destruction:e.destroyed === true},
    assessmentRequired:e.assessmentRequired === true,
    configuration:{before:hex64(before) ? before : null, after:hex64(after) ? after : null},
    assertion:result?.assertion === undefined ? 'not-observed' : pick(result.assertion, ['gmail-email-claim'], 'unexpected'),
    mcp:result?.mcp === undefined ? 'not-observed' : pick(result.mcp, ['mcp-calls-passed', 'mcp-calls-failed'], 'unexpected'),
  });
}

// S4 as the controller enforces it: first rejection by r + 60 s, never
// admitted again, at least three consecutive rejections.
function s4(probes) {
  const results = probes.map(p => p.result);
  const first = results.indexOf('access-rejected');
  return first >= 0 && offsets[first] <= 60 && results.slice(first).every(r => r === 'access-rejected') &&
    results.length - first >= 3 && results.slice(0, first).every(r => r === 'worker-admitted');
}

const sessionList = text => {
  if (text === '') return [];
  const list = typeof text === 'string' ? text.split(',') : null;
  return list && list.every(hex64) && new Set(list).size === list.length ? list : null;
};
const othersCount = text => {
  try {
    const map = JSON.parse(text);
    const lists = Object.entries(map);
    if (!lists.every(([id, sessions]) => hex64(id) && Array.isArray(sessions) && sessions.every(hex64))) return null;
    return {identities:lists.length, sessions:lists.reduce((n, [, s]) => n + s.length, 0)};
  } catch {
    return null;
  }
};

// Linux evidence job: the controller's JSON and the recovery job's outputs.
export function liveNote({sha, run, attempt, mode = 'normal', controller, recovery = {}, drill}) {
  if (!/^[a-f0-9]{40}$/.test(sha ?? '') || !/^[1-9]\d{0,19}$/.test(run ?? '') || !/^[1-9]\d{0,2}$/.test(attempt ?? '') ||
      !['normal', 's2-drill'].includes(mode)) {
    throw Error('phase86-live-note-rejected');
  }
  let c;
  try {
    c = JSON.parse(controller);
    if (c?.v !== 1) c = null;
  } catch {
    c = null;
  }
  // Re-project, so a malformed controller output cannot carry free text.
  c = c ? JSON.parse(controllerEvidence({
    result:{evidence:{outcome:c.outcome === 'pass' ? 'simulated-pass' : 'failed', failure:c.failure,
      cleanup:c.cleanup?.revocation, destroyed:c.cleanup?.destruction, fingerprints:c.fingerprints,
      utc:{issued:Date.parse(c.utc?.issued ?? ''), revocationRequested:Date.parse(c.utc?.revocationRequested ?? '')},
      timing:c.timing, baseline:c.baseline === 'not-observed' ? undefined : c.baseline,
      refresh:c.refresh === 'not-observed' ? undefined : c.refresh, assessmentRequired:c.assessmentRequired,
      probes:(Array.isArray(c.probes) ? c.probes : []).filter(p => p?.result !== 'not-observed')
        .map(p => ({offset:p.offset, result:p.result, dispatchedAfterRevocation:p.dispatched}))},
    client:c.client ? {clientId:c.client.id, authMethod:c.client.authMethod,
      grantTypes:typeof c.client.grantTypes === 'string' ? c.client.grantTypes.split(',') : null} : null,
    assertion:c.assertion === 'not-observed' ? undefined : c.assertion, mcp:c.mcp === 'not-observed' ? undefined : c.mcp},
    // e2e-oauth2: the recovery job reads the configuration before sign-in and after the run.
    before:hex64(recovery.digestBefore) ? recovery.digestBefore : c.configuration?.before,
    after:hex64(recovery.digestAfter) ? recovery.digestAfter : c.configuration?.after, clockOffset:c.clockOffset,
  })) : null;

  const workflowBefore = sessionList(recovery.workflowBefore);
  const others = othersCount(recovery.othersBefore);
  const issued = pick(recovery.issued, ['confirmed', 'not-requested'], 'not-observed');
  const revoke = pick(recovery.revoke, ['acknowledged', 'not-requested'], 'not-observed');
  const othersUnchanged = pick(recovery.othersUnchanged, ['true', 'false'], 'not-observed');
  const watch = pick(recovery.watch, ['clear', 'required'], 'not-observed');
  const fallback = pick(recovery.fallback, ['success', 'failure', 'skipped'], 'not-observed');
  // S2 (recovery runner): revoke_user once, then the session check; containment otherwise.
  const s2 = pick(recovery.s2, ['cleared', 'containment'], 'not-observed');
  const s2Before = /^(0|[1-9]\d{0,5})$/.test(recovery.s2Before ?? '') ? Number(recovery.s2Before) : null;
  const drilled = drill === 'ambiguous-issuance';
  const shown = value => value ?? 'not-observed';
  const unchanged = c?.configuration.before && c.configuration.after
    ? String(c.configuration.before === c.configuration.after) : 'not-observed';
  const probeLines = (c?.probes ?? offsets.map(offset => ({offset, result:'not-observed', dispatched:null})))
    .map(p => 'probe r+' + p.offset + 's: ' + p.result + (p.dispatched === null ? '' : ' (dispatched r+' + p.dispatched + 's)'));

  return [
    'PMCP e2e-oauth2 evidence v1',
    'commit: ' + sha, 'ref: refs/heads/main', 'event: push',
    'workflow: E2E · OAuth2 (release candidate)',
    'run: https://github.com/gunesis-game/pmcp/actions/runs/' + run + ' (attempt ' + attempt + ')',
    'mode: ' + mode,
    'authorization: the release-candidate pipeline (tests are the approval, #24)',
    'outcome: ' + (c?.outcome ?? 'not-observed') + (c?.failure ? ' (' + c.failure + ')' : ''),
    'client: id ' + shown(c?.client?.id) + ', auth ' + shown(c?.client?.authMethod) + ', grants ' + shown(c?.client?.grantTypes),
    'fingerprints (per-run HMAC-SHA256, truncated): access ' + shown(c?.fingerprints.access) + ', refresh ' + shown(c?.fingerprints.refresh),
    'utc: issued ' + shown(c?.utc.issued) + ', revocation requested ' + shown(c?.utc.revocationRequested),
    'clock offset (runner minus GitHub API Date, whole seconds): ' + (c?.clockOffset ?? 'not-observed'),
    'timing after issuance (s): baseline ' + shown(c?.timing.baseline) + ', identified ' + shown(c?.timing.identified) +
      ', revocation requested ' + shown(c?.timing.revocationRequested),
    'revocation acknowledged after request (s): ' + shown(c?.timing.revocationAcknowledged),
    'first rejection after request (s): ' + shown(c?.timing.firstRejection),
    'Gmail email claim (Access application token): ' + (c?.assertion ?? 'not-observed'),
    'baseline: ' + (c?.baseline ?? 'not-observed') + ' (MCP initialize answered by PMCP = admitted; 401 invalid_token at Access = rejected)',
    'MCP calls (tools/list, tools/call search_guide): ' + (c?.mcp ?? 'not-observed'),
    ...probeLines,
    'refresh: ' + (c?.refresh ?? 'not-observed'),
    'workflow sessions before issuance: ' + (workflowBefore === null ? 'not-observed'
      : workflowBefore.length + (workflowBefore.length ? ' (' + workflowBefore.map(v => v.slice(0, 16)).join(', ') + ')' : '')),
    'issued session (recovery runner): ' + issued,
    'revoke_user acknowledgement: ' + revoke,
    'other identities before revoke: ' + (others ? others.identities + ' identities, ' + others.sessions + ' sessions' : 'not-observed'),
    'other identities unchanged after revoke: ' + othersUnchanged,
    'configuration digest (oauth_configuration + policies): before ' + shown(c?.configuration.before) +
      ', after ' + shown(c?.configuration.after) + ', unchanged ' + unchanged,
    'drill: ' + (drilled ? 'ambiguous-issuance (exchanged grant discarded unused)' : 'none'),
    'S2 recovery (recovery runner): ' + s2 + ', workflow sessions before revoke_user ' + (s2Before ?? 'not-observed'),
    'cleanup: controller revocation ' + (c?.cleanup.revocation ?? false) + ', browser destruction ' + (c?.cleanup.destruction ?? false) +
      ', recovery watch ' + watch + ', independent fallback revoke ' + fallback,
    'assessment required: ' + (c?.assessmentRequired ?? false),
    'S1: ' + (issued === 'confirmed' ? 'observed' : 'not-observed'),
    'S2: ' + (c?.failure !== 'ambiguous-issuance' && c?.failure !== 'ambiguous-refresh' ? 'not-exercised'
      : s2 !== 'cleared' ? 'exercised, not cleared (' + s2 + ')'
      : s2Before > 0 ? 'observed' + (drilled ? ' (induced by the drill)' : '')
      : 'not-observed (no session to clear)'),
    'S3: ' + (revoke === 'acknowledged' ? 'observed' : 'not-observed'),
    'S4: ' + (c && s4(c.probes) ? 'observed' : 'not-observed'),
    'S5: ' + (c?.refresh === 'invalid_grant' ? 'observed' : 'not-observed'),
    // Shown only if another identity had a session to lose (operator decision 2026-12-06).
    'non-interference: ' + (othersUnchanged !== 'true' ? 'not-observed' :
      others?.sessions > 0 ? 'observed' : 'not-observed (no other sessions)'),
    'S6: recorded',
    'disclosure review: pending',
    'live-acceptance: pending review',
  ].join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2) throw Error();
    const e = process.env;
    process.stdout.write(liveNote({sha:e.PMCP_E2E_COMMIT, run:e.GITHUB_RUN_ID, attempt:e.GITHUB_RUN_ATTEMPT,
      mode:e.PMCP_E2E_MODE, controller:e.PMCP_E2E_CONTROLLER_EVIDENCE, recovery:{
        workflowBefore:e.PMCP_E2E_WORKFLOW_BEFORE, issued:e.PMCP_E2E_ISSUED,
        othersBefore:e.PMCP_E2E_OTHERS_BEFORE, revoke:e.PMCP_E2E_REVOKE,
        othersUnchanged:e.PMCP_E2E_OTHERS_UNCHANGED, watch:e.PMCP_E2E_WATCH, fallback:e.PMCP_E2E_FALLBACK,
        s2:e.PMCP_E2E_S2, s2Before:e.PMCP_E2E_S2_BEFORE, digestBefore:e.PMCP_E2E_DIGEST_BEFORE, digestAfter:e.PMCP_E2E_DIGEST_AFTER,
      }, drill:e.PMCP_E2E_MODE === 's2-drill' ? 'ambiguous-issuance' : ''}));
  } catch {
    console.error('phase86-live-note-rejected');
    process.exitCode = 1;
  }
}
