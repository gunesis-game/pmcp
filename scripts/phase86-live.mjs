// Phase 86 manual entry point. Live boundaries are deliberately unavailable
// until separately implemented and qualified; no provider import in dry mode.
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

export async function phase86Entry(args, {simulate, project, env = process.env} = {}) {
  const [mode, ...extra] = args;
  if (extra.length || !['dry','credentials','signin','live'].includes(mode)) {
    return {exitCode:2, message:'phase86-invalid-mode'};
  }
  if (mode === 'credentials') return checkCredentialBinding(env);
  // Fail closed even if credentials exist. No environment secret is read,
  // copied, printed or passed to an unqualified boundary in this slice.
  if (mode !== 'dry') {
    return {exitCode:2, message:'phase86-live-boundaries-not-qualified'};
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
