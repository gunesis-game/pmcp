import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {Phase86Browser} from '../phase86-browser.mjs';
import {Phase86ChromeDriverPin} from '../phase86-chromedriver-pin.mjs';
import {takeGmailCredentials} from '../phase86-gmail-credentials.mjs';
import {checkAccessAssertion, readAccessCerts} from '../phase86-access-assertion.mjs';
import {controllerEvidence} from '../phase86-live-evidence.mjs';
import {RequestChannel, recoveryJob, requests, runJobs, runOf} from './channel.mjs';
import {recoveryArmed} from './recovery.mjs';
import {stage} from './stage.mjs';

// The Windows side of one e2e-oauth2 run (#24 step 5): signs in as the test
// identity with the one-time PIN from Gmail, exchanges the code, makes real MCP
// calls and runs the S3–S5 probes and refresh. It holds the Gmail app password
// and GITHUB_TOKEN and no Cloudflare credential: every Cloudflare read and
// change is a request to the recovery job over the commit-status channel.
//   wait-for-arm   wait until the recovery job is serving, or fail
//   run            the normal run (mode normal) or the S2 drill (mode s2-drill)
// Only fixed words and the reduced S6 JSON leave this process.

export const pinSubject = 'Cloudflare Access login code for ' + stage.hostname;
const assertionFailures = new Set(['assertion-certs-unavailable', 'assertion-malformed', 'assertion-algorithm',
  'assertion-key', 'assertion-signature', 'assertion-issuer', 'assertion-audience', 'assertion-type',
  'assertion-subject', 'assertion-expiry', 'assertion-email-missing', 'assertion-email-not-gmail',
  'assertion-email-identity']);
// Budgets for requests to the recovery job. The exchange preflight shares the
// 30-second issuance bound with the exchange itself.
const budgets = {'preflight-signin':60000, 'preflight-exchange':20000, issued:60000, revoke:5000};
const forbidden = ['CLOUDFLARE_MASTER_TOKEN', 'CLOUDFLARE_API_TOKEN'];

// The controller's boundaries for executePhase86. The first preflight is the
// one before sign-in, the second the one before the code exchange.
export function boundaries({env, run, audience, channel, browser, signin, report,
  certs = readAccessCerts, check = checkAccessAssertion}) {
  if (!/^[a-f0-9]{64}$/.test(audience ?? '')) throw Error('e2e-oauth2-audience-rejected');
  const {mailbox, appPassword} = takeGmailCredentials(env);
  channel ??= new RequestChannel(run);
  browser ??= new Phase86Browser({env});
  signin ??= ({port, session}) => new Phase86ChromeDriverPin({port, session});
  const mailboxConfiguration = {mailbox, appPassword, mailboxFingerprint:stage.testFingerprint, subject:pinSubject};
  let pin, preflights = 0;
  return {
    preflight:async () => {
      const kind = ++preflights === 1 ? 'preflight-signin' : 'preflight-exchange';
      if (preflights > 2) return false;
      const ok = await channel.request(kind, budgets[kind]);
      report?.(kind + (ok ? '-passed' : '-refused'));
      return ok;
    },
    async authorizeBrowser(url, signal) {
      report?.('browser-starting');
      const driver = await browser.start(signal);
      report?.('browser-ready');
      pin = signin(driver);
      await pin.authorize(url, mailboxConfiguration, signal, report);
    },
    async inspectAssertion(signal) {
      if (!pin) throw Error('e2e-oauth2-assertion-rejected');
      const token = await pin.readAccessToken(signal, report);
      try {
        const outcome = check(token, await certs(fetch, AbortSignal.any([signal, AbortSignal.timeout(15000)])),
          {expectedAudience:audience});
        report?.('assertion-email-claim-gmail');
        return outcome;
      } catch (error) {
        report?.(assertionFailures.has(error?.message) ? error.message : 'assertion-rejected');
        throw Error('e2e-oauth2-assertion-rejected');
      } finally {
        token.fill(0);
      }
    },
    async destroy() {
      const clean = await browser.destroy();
      report?.(clean === true ? 'browser-cleanup-passed' : 'browser-cleanup-unconfirmed');
      return clean;
    },
    identify:() => channel.request('issued', budgets.issued),
    revoke:() => channel.request('revoke', budgets.revoke),
  };
}

// S6 clock offset: this runner's UTC minus GitHub's Date header, whole seconds.
async function clockOffset(run) {
  try {
    const response = await fetch('https://api.github.com/rate_limit', {redirect:'error', credentials:'omit',
      signal:AbortSignal.timeout(10000), headers:{Authorization:'Bearer ' + run.token, Accept:'application/vnd.github+json'}});
    void response.body?.cancel().catch(() => {});
    const served = Date.parse(response.headers.get('date') ?? '');
    return Number.isFinite(served) ? Math.round((Date.now() - served) / 1000) : null;
  } catch { return null; }
}

export async function controllerEntry([operation, ...extra], {env = process.env, write = appendFile, execute, report} = {}) {
  if (extra.length || env.RUNNER_OS !== 'Windows' || forbidden.some(key => Object.hasOwn(env, key))) {
    throw Error('e2e-oauth2-controller-context-rejected');
  }
  const run = runOf(env, env.PMCP_E2E_MODE);
  if (operation === 'wait-for-arm') {
    const deadline = AbortSignal.timeout(120000);
    const first = requests['preflight-signin'].step;
    while (!deadline.aborted) {
      let state = 'waiting';
      try { state = recoveryArmed(await runJobs(run, deadline), recoveryJob(run.mode), first); } catch {}
      if (state === 'armed') return 'recovery armed';
      if (state === 'closed') break;
      try { await delay(2000, undefined, {signal:deadline}); } catch { break; }
    }
    throw Error('recovery not armed');
  }
  if (operation !== 'run') throw Error('usage: controller.mjs wait-for-arm|run');
  env.PMCP_PHASE86_GMAIL_ADDRESS = stage.testIdentity;
  env.PMCP_PHASE86_GMAIL_APP_PASSWORD = env.PMCP_GMAIL_APP_PASSWORD;
  delete env.PMCP_GMAIL_APP_PASSWORD;
  const drill = run.mode === 's2-drill' ? 'ambiguous-issuance' : undefined;
  execute ??= (await import('../../tests/fixtures/phase86-live-composition.mjs')).executePhase86;
  let result;
  try {
    result = await execute({...boundaries({env, run, audience:env.PMCP_E2E_AUDIENCE, report}), ...(drill ? {drill} : {})});
  } catch {}
  const evidence = controllerEvidence({result, clockOffset:await clockOffset(run)});
  await write(env.GITHUB_OUTPUT, 'evidence=' + evidence + '\n', 'utf8');
  const projected = JSON.parse(evidence);
  if (drill) {
    if (projected.failure === 'ambiguous-issuance' && projected.cleanup?.destruction === true) return 'e2e-oauth2-s2-drill';
    throw Error('e2e-oauth2-s2-drill-failed');
  }
  if (projected.outcome === 'pass') return 'e2e-oauth2-pass';
  throw Error('e2e-oauth2-failed' + (projected.failure ? ' (' + projected.failure + ')' : ''));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  controllerEntry(process.argv.slice(2), {report:stage => console.log('e2e-oauth2-stage: ' + stage)})
    .then(message => console.log(message), error => { console.error(`::error::${error.message}`); process.exit(1); });
}
