import {resource} from '../tests/fixtures/phase86-client-wire.mjs';
import {workflowMailboxFingerprint} from './phase86-access-api.mjs';
import {Phase86Browser} from './phase86-browser.mjs';
import {Phase86ChromeDriverPin} from './phase86-chromedriver-pin.mjs';
import {takeGmailCredentials} from './phase86-gmail-credentials.mjs';
import {Phase86RevocationChannel} from './phase86-revocation-channel.mjs';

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
export function phase86Boundaries({env, preflight, mode, browser, channel, signin, report}) {
  if (typeof preflight !== 'function' || !['signin', 'live'].includes(mode)) {
    throw Error('phase86-boundaries-rejected');
  }
  const {mailbox, appPassword} = takeGmailCredentials(env);
  browser ??= new Phase86Browser({env});
  // Sign-in mode never revokes, so it needs no channel and no statuses: write.
  if (mode === 'live') channel ??= new Phase86RevocationChannel({env});
  signin ??= ({port, session}) => new Phase86ChromeDriverPin({port, session});
  const mailboxConfiguration = {mailbox, appPassword, mailboxFingerprint:workflowMailboxFingerprint, subject:pinSubject};

  return {
    preflight,
    async authorizeBrowser(url, signal) {
      report?.('browser-starting');
      const driver = await browser.start(signal);
      report?.('browser-ready');
      await signin(driver).authorize(url, mailboxConfiguration, signal, report);
    },
    async destroy() {
      const clean = await browser.destroy();
      report?.(clean === true ? 'browser-cleanup-passed' : 'browser-cleanup-unconfirmed');
      return clean;
    },
    ...(mode === 'live' ? {
      identify:() => channel.request('issued', identifyBudget),
      revoke:() => channel.request('revoke', revokeBudget),
    } : {}),
  };
}
