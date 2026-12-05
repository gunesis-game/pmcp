// Phase 86 manual entry point. Sign-in is wired to the approved preflight
// snapshot; live stays unavailable until qualified. No provider import in dry mode.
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
async function runSignin(env, {reader, boundaries, qualify, send} = {}) {
  try {
    const {approvedSnapshot} = await import('./phase86-preflight-snapshot.mjs');
    const {createLivePreflight} = await import('./phase86-live-preflight.mjs');
    reader ??= (await import('./phase86-preflight-reader.mjs')).phase86PreflightReader;
    boundaries ??= (await import('./phase86-live-boundaries.mjs')).phase86Boundaries;
    qualify ??= (await import('../tests/fixtures/phase86-live-composition.mjs')).qualifyPhase86Signin;
    send ??= (await import('../tests/fixtures/phase86-https.mjs')).phase86Https();
    const expected = approvedSnapshot(env);
    const preflight = createLivePreflight(expected, reader({env, approvedVersion:expected.activeVersion}));
    const result = await qualify({...boundaries({env, preflight, mode:'signin'}), send});
    if (result?.mode !== 'signin' || result.callback !== 'received' ||
        result.code !== 'discarded-unexchanged' || result.browser !== 'destroyed') {
      return {exitCode:1, message:'phase86-signin-failed'};
    }
    return {exitCode:0, message:'phase86-signin-pass'};
  } catch {
    return {exitCode:1, message:'phase86-signin-failed'};
  } finally {
    for (const key of runnerSecrets) delete env[key];
  }
}

export async function phase86Entry(args, {simulate, project, env = process.env, signin} = {}) {
  const [mode, ...extra] = args;
  if (extra.length || !['dry','credentials','signin','live'].includes(mode)) {
    return {exitCode:2, message:'phase86-invalid-mode'};
  }
  if (mode === 'credentials') return checkCredentialBinding(env);
  // Live stays refused until its S6 evidence projection is qualified (#20).
  if (mode === 'live') {
    return {exitCode:2, message:'phase86-live-boundaries-not-qualified'};
  }
  if (mode === 'signin') {
    if (!liveContext(env)) return {exitCode:2, message:'phase86-live-context-rejected'};
    return runSignin(env, signin);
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
  const result = await phase86Entry(process.argv.slice(2));
  (result.exitCode === 0 ? console.log : console.error)(result.message);
  process.exitCode = result.exitCode;
}
