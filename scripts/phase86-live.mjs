// Phase 86 manual entry point. Sign-in and live are wired to the approved
// preflight snapshot; the workflow decides whether they may run. No provider
// import in dry mode.
import {pathToFileURL} from 'node:url';
import {dryEvidence} from './phase86-dry-evidence.mjs';
import {takeGmailCredentials} from './phase86-gmail-credentials.mjs';

function checkCredentialBinding(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_REPOSITORY !== 'gunesis-game/pmcp') {
    return {exitCode:2, message:'phase86-credential-context-rejected'};
  }

  try {
    takeGmailCredentials(env);
    return {exitCode:0, message:'phase86-credential-binding-pass'};
  } catch {
    return {exitCode:1, message:'phase86-credential-binding-failed'};
  }
}

// Only the reviewed Windows controller job of a first attempt may sign in.
// The recovery credential is never present on this runner.
const liveContext = env => env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
  env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REPOSITORY === 'gunesis-game/pmcp' &&
  env.GITHUB_JOB === 'live' && env.RUNNER_OS === 'Windows' && env.GITHUB_RUN_ATTEMPT === '1' &&
  !Object.hasOwn(env, 'PMCP_PHASE86_RECOVERY_TOKEN');
const runnerSecrets = ['PMCP_PHASE86_PREFLIGHT_TOKEN', 'PMCP_PHASE86_GMAIL_ADDRESS', 'PMCP_PHASE86_GMAIL_APP_PASSWORD'];

// Sign-in qualification: one sign-in as the workflow identity, the code
// discarded unexchanged. The preflight compares Cloudflare with the operator-
// approved snapshot before sign-in and again before the (skipped) exchange.
// Provider modules load only here, never in dry mode.
async function runSignin(env, {reader, boundaries, qualify, send, report} = {}) {
  try {
    const {approvedSnapshot} = await import('./phase86-preflight-snapshot.mjs');
    const {createLivePreflight} = await import('./phase86-live-preflight.mjs');
    reader ??= (await import('./phase86-preflight-reader.mjs')).phase86PreflightReader;
    boundaries ??= (await import('./phase86-live-boundaries.mjs')).phase86Boundaries;
    qualify ??= (await import('../tests/fixtures/phase86-live-composition.mjs')).qualifyPhase86Signin;
    send ??= (await import('../tests/fixtures/phase86-https.mjs')).phase86Https();
    const expected = approvedSnapshot(env);
    const preflight = createLivePreflight(expected, reader({env, approvedVersion:expected.activeVersion}));
    const result = await qualify({...boundaries({env, preflight, mode:'signin', ...(report ? {report} : {})}), send,
      ...(report ? {report} : {})});
    const lateness = result?.dispatch?.maxLatenessMs;
    if (result?.mode !== 'signin' || result.callback !== 'received' ||
        result.code !== 'discarded-unexchanged' || result.browser !== 'destroyed' ||
        result.assertion !== 'gmail-email-claim' || result.dispatch?.dispatches !== 7 ||
        !Number.isSafeInteger(lateness) || lateness < 0 || lateness > 250) {
      return {exitCode:1, message:'phase86-signin-failed'};
    }
    // Worst dispatch lateness, bucketed so the log carries no fine-grained timing.
    report?.('dispatch-max-lateness-' + (lateness < 10 ? 'under-10ms' : lateness < 50 ? 'under-50ms' :
      lateness < 100 ? 'under-100ms' : 'within-250ms'));
    return {exitCode:0, message:'phase86-signin-pass'};
  } catch {
    return {exitCode:1, message:'phase86-signin-failed'};
  } finally {
    for (const key of runnerSecrets) delete env[key];
  }
}

// Live S1–S6 run. Same approved preflight as signin; the configuration digest
// of the first preflight read and of a read after the run, and the clock
// offset, go into the S6 projection, which is the only output besides status.
// PMCP_PHASE86_DRILL=ambiguous-issuance (S2 drill, #5) discards the exchanged
// grant unused; the run then succeeds only as an ambiguous issuance with the
// browser destroyed, and the recovery runner must perform S2.
async function runLive(env, {reader, boundaries, execute, write, report} = {}) {
  let evidence;
  const drill = env.PMCP_PHASE86_DRILL === undefined || env.PMCP_PHASE86_DRILL === '' ? undefined : env.PMCP_PHASE86_DRILL;
  try {
    if (drill !== undefined && drill !== 'ambiguous-issuance') throw Error('drill');
    const {approvedSnapshot} = await import('./phase86-preflight-snapshot.mjs');
    const {createLivePreflight} = await import('./phase86-live-preflight.mjs');
    const {controllerEvidence} = await import('./phase86-live-evidence.mjs');
    reader ??= (await import('./phase86-preflight-reader.mjs')).phase86PreflightReader;
    boundaries ??= (await import('./phase86-live-boundaries.mjs')).phase86Boundaries;
    execute ??= (await import('../tests/fixtures/phase86-live-composition.mjs')).executePhase86;
    write ??= (await import('node:fs/promises')).appendFile;
    if (typeof env.GITHUB_OUTPUT !== 'string' || env.GITHUB_OUTPUT.length === 0) throw Error('output');
    const expected = approvedSnapshot(env);
    const observe = reader({env, approvedVersion:expected.activeVersion});
    const capture = {};
    const read = async () => {
      const observed = await observe();
      capture.before ??= observed.configurationDigest;
      capture.clockOffset ??= observed.clockOffset;
      return observed;
    };
    let result;
    try {
      result = await execute({...boundaries({env, preflight:createLivePreflight(expected, read), mode:'live', report}),
        ...(drill ? {drill} : {})});
    } catch {}
    try { capture.after = (await observe()).configurationDigest; } catch {}
    evidence = controllerEvidence({result, ...capture});
    await write(env.GITHUB_OUTPUT, 'evidence=' + evidence + '\n', 'utf8');
  } catch {
    return {exitCode:1, message:'phase86-live-failed'};
  } finally {
    for (const key of runnerSecrets) delete env[key];
  }
  const projected = JSON.parse(evidence);
  if (drill) {
    return projected.failure === 'ambiguous-issuance' && projected.cleanup?.destruction === true
      ? {exitCode:0, message:'phase86-live-s2-drill'} : {exitCode:1, message:'phase86-live-failed'};
  }
  return projected.outcome === 'pass'
    ? {exitCode:0, message:'phase86-live-pass'} : {exitCode:1, message:'phase86-live-failed'};
}

export async function phase86Entry(args, {simulate, project, env = process.env, signin, live} = {}) {
  const [mode, ...extra] = args;
  if (extra.length || !['dry','credentials','signin','live'].includes(mode)) {
    return {exitCode:2, message:'phase86-invalid-mode'};
  }
  if (mode === 'credentials') return checkCredentialBinding(env);
  if (mode === 'signin' || mode === 'live') {
    if (!liveContext(env)) return {exitCode:2, message:'phase86-live-context-rejected'};
    return mode === 'signin' ? runSignin(env, signin) : runLive(env, live);
  }
  try {
    const run = simulate ?? (await import('../tests/fixtures/phase86-harness.mjs')).simulate;
    const reduce = project ?? (await import('../tests/fixtures/phase86-evidence.mjs')).reducedEvidence;
    const evidence = reduce(await run({singlePrincipal:true,inactive:true,
      configVerified:true,clockVerified:true,cleanupReady:true}));
    if (evidence.mode !== 'synthetic-only' || evidence.authorization !== 'not-used' ||
        evidence.outcome !== 'simulated-pass' || evidence.preflight !== true ||
        evidence.cleanup?.revocation !== true || evidence.cleanup?.destruction !== true ||
        evidence.assessmentRequired !== false) {
      return {exitCode:1,message:'phase86-dry-failed'};
    }
    dryEvidence(evidence);
    return {exitCode:0,message:'phase86-dry-pass'};
  } catch {
    return {exitCode:1,message:'phase86-dry-failed'};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await phase86Entry(process.argv.slice(2), {
    signin:{report:stage => console.log('phase86-signin-stage: ' + stage)},
    live:{report:stage => console.log('phase86-signin-stage: ' + stage)},
  });
  (result.exitCode === 0 ? console.log : console.error)(result.message);
  process.exitCode = result.exitCode;
}
