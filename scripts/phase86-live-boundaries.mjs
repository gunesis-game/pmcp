import {resource} from '../tests/fixtures/phase86-client-wire.mjs';
import {workflowMailboxFingerprint} from './phase86-access-api.mjs';
import {Phase86Browser} from './phase86-browser.mjs';
import {Phase86ChromeDriverPin} from './phase86-chromedriver-pin.mjs';
import {takeGmailCredentials} from './phase86-gmail-credentials.mjs';
import {Phase86RevocationChannel} from './phase86-revocation-channel.mjs';
import {checkAccessAssertion, readAccessCerts} from './phase86-access-assertion.mjs';

// Fixed outcomes of the Stage 3 email claim check; anything else is reported generically.
const assertionFailures = new Set(['assertion-certs-unavailable', 'assertion-malformed', 'assertion-algorithm',
  'assertion-key', 'assertion-signature', 'assertion-issuer', 'assertion-audience', 'assertion-type',
  'assertion-subject', 'assertion-expiry', 'assertion-email-missing', 'assertion-email-not-gmail',
  'assertion-email-identity']);

// Use the observed Cloudflare Access email subject for the protected resource.
export const pinSubject = 'Cloudflare Access login code for ' + new URL(resource).hostname;

// Budgets for the two requests to the recovery runner. S1 must finish inside
// the controller's 120 s revoke budget; the revoke acknowledgement must land
// before the r + 5 s probe, or the run fails on timing (channel decision).
export const identifyBudget = 60000;
export const revokeBudget = 5000;

// Wires the qualified Windows-runner boundaries for executePhase86 and
// qualifyPhase86Signin. The preflight is supplied by the caller. The Gmail
// credentials are taken out of env here and held only by the sign-in boundary.
export function phase86Boundaries({env, preflight, mode, browser, channel, signin, report,
  certs = readAccessCerts, check = checkAccessAssertion}) {
  if (typeof preflight !== 'function' || !['signin', 'live'].includes(mode)) {
    throw Error('phase86-boundaries-rejected');
  }
  const {mailbox, appPassword} = takeGmailCredentials(env);
  browser ??= new Phase86Browser({env});
  // Sign-in mode never revokes, so it needs no channel and no statuses: write.
  if (mode === 'live') channel ??= new Phase86RevocationChannel({env});
  signin ??= ({port, session}) => new Phase86ChromeDriverPin({port, session});
  const mailboxConfiguration = {mailbox, appPassword, mailboxFingerprint:workflowMailboxFingerprint, subject:pinSubject};
  let pin;

  return {
    preflight,
    async authorizeBrowser(url, signal) {
      report?.('browser-starting');
      const driver = await browser.start(signal);
      report?.('browser-ready');
      pin = signin(driver);
      await pin.authorize(url, mailboxConfiguration, signal, report);
    },
    async destroy() {
      const clean = await browser.destroy();
      report?.(clean === true ? 'browser-cleanup-passed' : 'browser-cleanup-unconfirmed');
      return clean;
    },
    ...(mode === 'signin' ? {
      // Stage 3: the signed-in browser's Access application token must carry the
      // workflow identity's Gmail email claim under the Worker's rules.
      async inspectAssertion(signal) {
        if (!pin) throw Error('phase86-assertion-rejected');
        const token = await pin.readAccessToken(signal, report);
        try {
          const outcome = check(token, await certs(fetch, AbortSignal.any([signal, AbortSignal.timeout(15000)])));
          report?.('assertion-email-claim-gmail');
          return outcome;
        } catch (error) {
          report?.(assertionFailures.has(error?.message) ? error.message : 'assertion-rejected');
          throw Error('phase86-assertion-rejected');
        } finally {
          token.fill(0);
        }
      },
    } : {}),
    ...(mode === 'live' ? {
      identify:() => channel.request('issued', identifyBudget),
      revoke:() => channel.request('revoke', revokeBudget),
    } : {}),
  };
}
