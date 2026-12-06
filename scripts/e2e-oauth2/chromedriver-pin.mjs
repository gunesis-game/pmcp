import {request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {oauth, redirect, resource} from '../../tests/fixtures/e2e-oauth2/client-wire.mjs';
import {GmailPin} from './gmail-pin.mjs';

const maxDriverResponse = 32 * 1024;
// WebDriver error codes reported as fixed labels; anything else is 'other'.
const driverErrors = new Map([['javascript error', 'javascript-error'], ['no such window', 'no-such-window'],
  ['no such frame', 'no-such-frame'], ['no such execution context', 'no-such-execution-context'],
  ['script timeout', 'script-timeout'], ['timeout', 'timeout'], ['unexpected alert open', 'unexpected-alert'],
  ['invalid session id', 'invalid-session'], ['unknown error', 'unknown-error']]);
// After the PIN, read-only checks can race a page unload (run 47582617033): retry them, never a navigation or approval.
const redirectRetries = 5;
const redirectRetryMs = 250;
const resourceOrigin = new URL(resource).origin;

function unexpectedRedirectLabel(url) {
  if (url.origin === resourceOrigin) {
    return url.pathname.startsWith('/cdn-cgi/access/') ? 'pin-redirect-pmcp-app-access-path' : 'pin-redirect-pmcp-app';
  }
  if (url.protocol === 'chrome-error:') return 'pin-redirect-chromium-error';
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return 'pin-redirect-alternate-loopback';
  if (url.href === 'about:blank') return 'pin-redirect-browser-blank';
  return url.protocol === 'https:' ? 'pin-redirect-other-https' : 'pin-redirect-other-scheme';
}

const formRenderMs = 12000;
const actionRoutes = new Set(['action-route-verify', 'action-route-verify-pin', 'action-route-verify-otp', 'action-route-otp', 'action-route-pin', 'action-route-code', 'action-route-callback-exact', 'action-route-callback-nested', 'action-route-oauth', 'action-route-sso', 'action-route-unknown']);
const rendering = new Set(['waiting', 'field-count', 'field-form', 'submit-count']);
const email = 'input[type="email"], input[name="email"]';
const pin = 'input[autocomplete="one-time-code"], input[name="pin"], input[name="code"], input[name="otp"]';

// Runs in the top-level document through the owned local WebDriver session.
// Inspection is read-only. The submission call revalidates before touching credentials.
function accessForm(origin, selector, value, pinForm, readNonce, expectedNonce) {
  if (window.top !== window || location.origin !== origin ||
      !/^\/cdn-cgi\/access\/(?:login|verify-code)(?:\/|$)/.test(location.pathname)) {
    return 'wrong-page';
  }
  if (document.readyState === 'loading') return 'waiting';
  const visible = element => !element.disabled && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible';
  const fields = [...document.querySelectorAll(selector)].filter(visible);
  if (fields.length === 0) return 'waiting';
  if (fields.length !== 1) return 'field-count';
  const field = fields[0];
  const form = field.form;
  if (!form || field.readOnly) return 'field-form';
  const action = new URL(form.action);
  const buttons = [...form.elements].filter(element => element.type === 'submit' && visible(element));
  const [button] = buttons;
  if (form.method !== 'post') return 'method';
  if (action.origin !== origin || action.username || action.password) return 'action-origin';
  if (form.target && form.target !== '_self') return 'target';
  if (buttons.length !== 1) return 'submit-count';
  if (['formaction', 'formmethod', 'formtarget', 'formenctype', 'formnovalidate']
    .some(attribute => button.hasAttribute(attribute))) return 'submit-override';
  const pinCallback = pinForm && action.pathname === '/cdn-cgi/access/callback';
  if (!pinCallback && !/^\/cdn-cgi\/access\/(?:login|verify-code)(?:\/|$)/.test(action.pathname)) {
    const match = /^\/cdn-cgi\/access\/(verify|verify-pin|verify-otp|otp|pin|code|callback|oauth|sso)(?:\/|$)/.exec(action.pathname);
    if (match?.[1] === 'callback') {
      return action.pathname === '/cdn-cgi/access/callback'
        ? 'action-route-callback-exact'
        : 'action-route-callback-nested';
    }
    return match ? 'action-route-' + match[1] : 'action-route-unknown';
  }
  if (readNonce || expectedNonce !== null) {
    const nonces = action.searchParams.getAll('nonce');
    const pageNonces = new URL(location.href).searchParams.getAll('nonce');
    const fields = [...form.elements].filter(element => element.name === 'nonce' && !element.disabled);
    if (nonces.length > 1 || pageNonces.length > 1 || fields.length > 1) return 'request-nonce-unavailable';
    nonces.push(...pageNonces);
    if (fields.length === 1) nonces.push(fields[0].value);
    const nonce = nonces[0];
    if (typeof nonce !== 'string' || !/^[!-~]{8,4096}$/.test(nonce) ||
        nonces.some(candidate => candidate !== nonce)) return 'request-nonce-unavailable';
    if (readNonce) return {nonce};
    if (nonce !== expectedNonce) return 'request-nonce-unavailable';
  }
  if (value === null) return 'ready';
  field.value = value;
  try {
    if (!form.checkValidity()) return 'unsafe-form';
    HTMLFormElement.prototype.requestSubmit.call(form, button);
    return 'submitted';
  } finally {
    field.value = '';
  }
}

const script = 'return (' + accessForm.toString() + ')(...arguments);';

function pinPageOutcome(origin) {
  if (window.top !== window || location.origin !== origin ||
      document.readyState !== 'complete' || !document.body) return 'waiting';
  const text = document.body.innerText;
  if (/this one-time pin has already been used/i.test(text)) return 'code-used';
  if (/that account does not have access/i.test(text)) return 'rejected';
  return 'waiting';
}

const pinOutcomeScript = 'return (' + pinPageOutcome.toString() + ')(...arguments);';

// Runs in the top-level document through the owned local WebDriver session.
// Returns fixed labels only. Approves only a strict single-form Access consent page.
export function accessConsent(pages, resourceHost, approve) {
  // A control named action, method, target or elements shadows the form property of that name
  // (Cloudflare's consent buttons are named action, run 47583684590), so read the real values.
  const property = (form, name) => Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, name).get.call(form);
  const allowed = pages.some(([origin, path]) => location.origin === origin &&
    (path.endsWith('/') ? location.pathname.startsWith(path) : location.pathname === path));
  if (window.top !== window || !allowed) return {state:'wrong-page'};
  if (document.readyState !== 'complete' || !document.body) return {state:'loading'};
  const visible = element => !element.disabled && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible';
  const label = element => (element.innerText || element.value || '').trim().replace(/\s+/g, ' ');
  const buttons = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')].filter(visible);
  const approving = buttons.filter(button => /^(?:allow|authori[sz]e|approve|grant)(?: access)?$/i.test(label(button)));
  const text = document.body.innerText;
  const forms = [...document.forms].filter(form => [...property(form, 'elements')].some(visible));
  const status = performance.getEntriesByType('navigation')[0]?.responseStatus;
  const page = [
    typeof status === 'number' && status >= 200 && status < 600 ? 'status-' + Math.floor(status / 100) + 'xx' : 'status-unknown',
    'forms-' + (forms.length > 1 ? 'many' : forms.length),
    'buttons-' + (buttons.length > 1 ? 'many' : buttons.length),
    ...(approving.length ? ['approve-button'] : []),
    ...(buttons.some(button => /^(?:deny|cancel|reject|decline)$/i.test(label(button))) ? ['deny-button'] : []),
    ...(document.querySelector('input[autocomplete="one-time-code"], input[name="pin"], input[name="code"]') ? ['pin-field'] : []),
    ...(document.querySelector('input[type="email"], input[name="email"]') ? ['email-field'] : []),
    ...(document.querySelector('iframe') ? ['iframe'] : []),
    ...(text.toLowerCase().includes(resourceHost) || /\bpmcp\b/i.test(text) ? ['names-resource'] : []),
    ...(forms.length === 1 ? ['method-' + (['get', 'post', 'dialog'].includes(property(forms[0], 'method'))
      ? property(forms[0], 'method') : 'other')] : []),
  ];
  if (approving.length === 0) return {state:'none', page};
  if (approving.length !== 1) return {state:'button-count', page};
  const [button] = approving;
  const form = button.form;
  if (!form) return {state:'no-form', page};
  if (forms.length !== 1 || forms[0] !== form) return {state:'form-count', page};
  const action = new URL(property(form, 'action'));
  const method = property(form, 'method');
  const target = property(form, 'target');
  if (action.origin !== location.origin || action.username || action.password) return {state:'action-origin', page};
  // Cloudflare's Managed OAuth consent form submits by GET; that is accepted only to its own OAuth path
  // on this origin (operator decision 2026-12-06). Every other method is refused.
  if (method !== 'post' && !(method === 'get' && action.pathname.startsWith('/cdn-cgi/access/oauth/'))) {
    return {state:'method', page};
  }
  if (target && target !== '_self') return {state:'target', page};
  if (['formaction', 'formmethod', 'formtarget', 'formenctype', 'formnovalidate']
    .some(attribute => button.hasAttribute(attribute))) return {state:'submit-override', page};
  if (!page.includes('names-resource')) return {state:'resource-unnamed', page};
  if (!approve) return {state:'ready', page};
  HTMLFormElement.prototype.requestSubmit.call(form, button);
  return {state:'submitted', page};
}

const consentScript = 'return (' + accessConsent.toString() + ')(...arguments);';
const consentPageLabels = new Set(['status-2xx', 'status-3xx', 'status-4xx', 'status-5xx', 'status-unknown',
  'forms-0', 'forms-1', 'forms-many', 'buttons-0', 'buttons-1', 'buttons-many', 'approve-button', 'deny-button',
  'pin-field', 'email-field', 'iframe', 'names-resource', 'method-get', 'method-post', 'method-dialog', 'method-other']);
const consentRejections = new Set(['button-count', 'no-form', 'form-count', 'method', 'action-origin', 'target',
  'submit-override', 'resource-unnamed']);
const consentDescribeMs = 5000;


function driverCommand(port, session, path, body, signal) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const failed = (kind = 'transport') => {
      const error = Error('e2e-oauth2-browser-command-failed');
      error.driverError = kind;
      reject(error);
    };
    const outbound = request({
      host: '127.0.0.1', port, path: '/session/' + session + path,
      method: payload === undefined ? 'GET' : 'POST', agent: false,
      headers: payload === undefined ? {} : {
        'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(payload),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('error', () => failed());
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxDriverResponse) {
          response.destroy();
          failed();
        } else {
          chunks.push(chunk);
        }
      });
      response.on('end', () => {
        try {
          const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (response.statusCode !== 200 || !Object.hasOwn(result, 'value')) {
            return failed(driverErrors.get(result?.value?.error) ?? 'other');
          }
          resolve(result.value);
        } catch {
          failed('other');
        }
      });
    });
    outbound.on('error', () => failed());
    outbound.end(payload);
  });
}

export class ChromeDriverPin {
  #command;
  #authorization;
  #done;
  #accessAuthorized;
  #accessConsent;
  #requestPin;
  #used = false;
  #completed = false;
  #tokenRead = false;
  #correlate;

  constructor({port, session, syntheticOrigin, requestPin}) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
        typeof session !== 'string' || !/^[a-f0-9]{32}$/.test(session) ||
        (syntheticOrigin !== undefined &&
          (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(syntheticOrigin) || typeof requestPin !== 'function'))) {
      throw Error('e2e-oauth2-browser-configuration-rejected');
    }
    this.#command = (path, body, signal) => driverCommand(port, session, path, body, signal);
    this.#authorization = new URL(syntheticOrigin ? '/cdn-cgi/access/oauth/authorization' : oauth + 'authorization',
      syntheticOrigin);
    this.#done = new URL('/pmcp-oauth/done', syntheticOrigin ?? redirect);
    // Cloudflare Access sets the application cookie here before continuing the OAuth flow.
    this.#accessAuthorized = syntheticOrigin ? null : new URL('/cdn-cgi/access/authorized', resourceOrigin);
    // Managed OAuth then shows its consent screen on the application domain (run 47580862795).
    this.#accessConsent = syntheticOrigin ? null : new URL('/cdn-cgi/access/oauth/consent', resourceOrigin);
    this.#correlate = syntheticOrigin === undefined;
    this.#requestPin = syntheticOrigin ? requestPin : input => new GmailPin().request(input);
  }

  async #form(selector, value, signal, readNonce = false, expectedNonce = null) {
    return this.#command('/execute/sync', {script, args:[this.#authorization.origin, selector, value, selector === pin, readNonce, expectedNonce]}, signal);
  }

  async #submit(selector, value, signal, report, expectedNonce) {
    const ready = AbortSignal.any([signal, AbortSignal.timeout(formRenderMs)]);
    let status = 'waiting';
    const reportMissingForm = () => {
      if (status === 'waiting') report?.('pin-form-field-unavailable');
      else report?.('pin-form-rejected-' + status);
    };
    for (;;) {
      try {
        status = await this.#form(selector, null, ready);
      } catch (error) {
        if (ready.aborted) reportMissingForm();
        else report?.('pin-form-inspection-command-failed');
        throw error;
      }
      if (status === 'ready') break;
      if (!rendering.has(status)) {
        if (actionRoutes.has(status)) {
          report?.('pin-form-rejected-action-path');
          report?.('pin-form-' + status);
        } else if (['method', 'action-origin', 'target', 'submit-override'].includes(status)) {
          report?.('pin-form-rejected-' + status);
        } else {
          report?.(status === 'wrong-page' ? 'pin-form-page-rejected' : 'pin-form-rejected');
        }
        throw Error('e2e-oauth2-browser-form-rejected');
      }
      try {
        await delay(100, undefined, {signal:ready});
      } catch (error) {
        reportMissingForm();
        throw error;
      }
    }
    // No retries after a command that might have submitted a form.
    report?.('pin-form-ready');
    let outcome;
    try {
      outcome = await this.#form(selector, value, signal, false, expectedNonce);
    } catch (error) {
      report?.('pin-submit-command-failed');
      throw error;
    }
    if (outcome !== 'submitted') {
      report?.('pin-submit-form-rejected');
      throw Error('e2e-oauth2-browser-submission-rejected');
    }
  }

  async authorize(url, mailboxConfiguration, signal, report) {
    if (this.#used || !(signal instanceof AbortSignal)) throw Error('e2e-oauth2-browser-authorization-rejected');
    this.#used = true;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(170000)]);
    try {
      const target = new URL(url);
      if (target.origin !== this.#authorization.origin || target.pathname !== this.#authorization.pathname ||
          target.username || target.password || !target.search || target.hash) {
        throw Error('e2e-oauth2-browser-url-rejected');
      }
      await this.#command('/url', {url: target.href}, deadline);
      report?.('authorization-page-opened');
      let expectedNonce;
      const received = await this.#requestPin({
        ...(this.#correlate ? {correlateOrigin:this.#authorization.origin} : {}),
        ...mailboxConfiguration, signal: deadline,
        requestCode: async (mailbox, mailSignal) => {
          report?.('mailbox-ready');
          await this.#submit(email, mailbox, mailSignal);
          report?.('email-submitted');
          if (this.#correlate || report) {
            const inspect = AbortSignal.any([mailSignal, AbortSignal.timeout(formRenderMs)]);
            try {
              for (;;) {
                const status = await this.#form(pin, null, inspect, this.#correlate);
                if (typeof status?.nonce === 'string') {
                  expectedNonce = status.nonce;
                  report?.('pin-entry-form-observed');
                  return expectedNonce;
                }
                if (status === 'ready') {
                  report?.('pin-entry-form-observed');
                  break;
                }
                if (actionRoutes.has(status)) {
                  report?.('pin-form-' + status);
                  break;
                }
                await delay(250, undefined, {signal:inspect});
              }
            } catch {
              report?.('pin-entry-form-unconfirmed');
            }
          }
          if (this.#correlate) {
            report?.('pin-request-nonce-unavailable');
            throw Error('e2e-oauth2-pin-request-nonce-unavailable');
          }
        },
      });
      if (typeof received !== 'string' || !/^\d{6}$/.test(received)) throw Error('e2e-oauth2-browser-pin-rejected');
      report?.('matching-pin-parsed');
      if (this.#correlate) report?.('pin-email-request-matched');
      await this.#submit(pin, received, deadline, report, expectedNonce);
      report?.('pin-submitted');
      let callbackObserved = false, accessAuthorizedObserved = false, accessConsentObserved = false;
      let consentApproved = false, consentDescribed = false, consentSince = 0, consentHref, approvedHref;
      let reopened = false;
      // Set while a command that navigates or approves is outstanding; such a command is never repeated.
      let committing = false, retried = false, retries = 0;
      const driverErrorsSeen = new Set();
      const consentPages = this.#accessAuthorized && [[this.#accessAuthorized.origin, this.#accessAuthorized.pathname],
        [this.#accessConsent.origin, this.#accessConsent.pathname], [this.#authorization.origin, '/cdn-cgi/access/']];
      const resourceHost = this.#accessAuthorized?.hostname;
      for (;;) {
        let current;
        try {
          current = new URL(await this.#command('/url', undefined, deadline));
          if (report && current.origin === this.#authorization.origin) {
            const outcome = await this.#command('/execute/sync',
              {script:pinOutcomeScript, args:[this.#authorization.origin]}, deadline);
            if (outcome === 'code-used') report('pin-redirect-cloudflare-code-used');
            if (outcome === 'rejected') report('pin-redirect-cloudflare-rejected');
            if (outcome === 'code-used' || outcome === 'rejected') break;
          }
          if (reopened && current.origin === this.#authorization.origin &&
              /^\/cdn-cgi\/access\/login(?:\/|$)/.test(current.pathname)) {
            // The reopened authorization must use the existing Access session; never request a second PIN.
            report?.('authorization-reopen-login-required');
            throw Error('e2e-oauth2-browser-reopen-rejected');
          }
          if (consentPages && !consentApproved) {
            let consent = await this.#command('/execute/sync',
              {script:consentScript, args:[consentPages, resourceHost, false]}, deadline);
            const state = consent?.state;
            if (current.href !== consentHref) {
              consentHref = current.href;
              consentSince = Date.now();
            }
            const describe = () => {
              if (consentDescribed) return;
              consentDescribed = true;
              const labels = Array.isArray(consent?.page) ? consent.page : [];
              for (const label of new Set(labels)) {
                if (consentPageLabels.has(label)) report?.('consent-page-' + label);
              }
            };
            if (consentRejections.has(state)) {
              describe();
              report?.('consent-rejected-' + state);
              throw Error('e2e-oauth2-browser-consent-rejected');
            }
            if (state === 'ready') {
              describe();
              committing = true;
              consent = await this.#command('/execute/sync',
                {script:consentScript, args:[consentPages, resourceHost, true]}, deadline);
              committing = false;
              if (consent?.state !== 'submitted') {
                report?.('consent-submit-rejected');
                throw Error('e2e-oauth2-browser-consent-rejected');
              }
              consentApproved = true;
              approvedHref = current.href;
              report?.('consent-approved');
            } else if (state === 'none' && current.origin === this.#accessAuthorized.origin &&
                current.pathname === this.#accessAuthorized.pathname && consent.page?.includes('status-4xx')) {
              // Access completed sign-in on the team domain but rejected the application-domain hop.
              // Reopen the same authorization URL once so Access issues the code from that session.
              describe();
              if (reopened) {
                report?.('authorization-reopen-rejected');
                throw Error('e2e-oauth2-browser-reopen-rejected');
              }
              reopened = true;
              report?.('authorization-reopened');
              committing = true;
              await this.#command('/url', {url: target.href}, deadline);
              committing = false;
              retries = 0;
              continue;
            } else if (state === 'none' && Date.now() - consentSince >= consentDescribeMs) {
              describe();
            }
          } else if (consentPages && current.href !== approvedHref) {
            // A second consent page after the approved one has navigated away is never approved.
            approvedHref = undefined;
            const again = await this.#command('/execute/sync',
              {script:consentScript, args:[consentPages, resourceHost, false]}, deadline);
            if (again?.state === 'ready') {
              report?.('consent-repeated');
              throw Error('e2e-oauth2-browser-consent-repeated');
            }
          }
        } catch (error) {
          if (/^e2e-oauth2-browser-(?:consent|reopen)-/.test(error?.message)) throw error;
          if (deadline.aborted) {
            report?.('pin-redirect-deadline-exceeded');
            throw error;
          }
          const kind = error?.message === 'e2e-oauth2-browser-command-failed' ? error.driverError : undefined;
          if (kind && !driverErrorsSeen.has(kind)) {
            driverErrorsSeen.add(kind);
            report?.('pin-redirect-driver-' + kind);
          }
          if (!kind || committing || retries >= redirectRetries) {
            report?.('pin-redirect-command-failed');
            throw error;
          }
          if (!retried) report?.('pin-redirect-command-retried');
          retried = true;
          retries++;
          try {
            await delay(redirectRetryMs, undefined, {signal: deadline});
          } catch (aborted) {
            report?.('pin-redirect-deadline-exceeded');
            throw aborted;
          }
          continue;
        }
        retries = 0;
        if (current.href === this.#done.href) {
          report?.('callback-browser-redirect-completed');
          this.#completed = true;
          return;
        }
        if (this.#accessAuthorized && current.origin === this.#accessAuthorized.origin &&
            current.pathname === this.#accessAuthorized.pathname) {
          if (!accessAuthorizedObserved) report?.('pin-redirect-pmcp-access-authorized');
          accessAuthorizedObserved = true;
        } else if (this.#accessConsent && current.origin === this.#accessConsent.origin &&
            current.pathname === this.#accessConsent.pathname) {
          // Only this exact page waits here; the strict consent check above decides whether it is approved.
          if (!accessConsentObserved) report?.('pin-redirect-pmcp-access-consent');
          accessConsentObserved = true;
        } else if (current.origin !== this.#authorization.origin) {
          if (current.origin !== this.#done.origin || current.pathname !== '/pmcp-oauth/callback') {
            report?.(current.origin === this.#done.origin
              ? 'pin-redirect-unexpected-loopback-path' : 'pin-redirect-unexpected-origin');
            if (current.origin !== this.#done.origin) report?.(unexpectedRedirectLabel(current));
            throw Error('e2e-oauth2-browser-callback-rejected');
          }
          if (!callbackObserved) report?.('pin-redirect-loopback-callback-observed');
          callbackObserved = true;
        }
        try {
          await delay(100, undefined, {signal: deadline});
        } catch (error) {
          report?.('pin-redirect-deadline-exceeded');
          throw error;
        }
      }
      throw Error('e2e-oauth2-browser-callback-rejected');
    } catch {
      throw Error(deadline.aborted ? 'e2e-oauth2-browser-deadline-exceeded' : 'e2e-oauth2-browser-authorization-failed');
    }
  }

  // Stage 3 (#5): once, after a completed sign-in, open the protected resource so the browser
  // presents its Access application session, then read that session's token for the email
  // claim check. The token is returned in memory only and never reported.
  async readAccessToken(signal, report) {
    if (!this.#completed || this.#tokenRead || !(signal instanceof AbortSignal)) {
      throw Error('e2e-oauth2-browser-assertion-rejected');
    }
    this.#tokenRead = true;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
    let stage = 'assertion-resource-unavailable';
    try {
      await this.#command('/url', {url:resource}, deadline);
      const current = new URL(await this.#command('/url', undefined, deadline));
      if (current.origin !== resourceOrigin) {
        stage = 'assertion-resource-redirected';
        throw Error();
      }
      report?.('assertion-resource-opened');
      stage = 'assertion-cookie-unavailable';
      const cookie = await this.#command('/cookie/CF_Authorization', undefined, deadline);
      const host = new URL(resource).hostname;
      if (cookie?.name !== 'CF_Authorization' || typeof cookie.value !== 'string' || cookie.value.length === 0 ||
          cookie.secure !== true || cookie.httpOnly !== true || ![host, '.' + host].includes(cookie.domain)) {
        throw Error();
      }
      report?.('assertion-cookie-read');
      return Buffer.from(cookie.value, 'ascii');
    } catch {
      report?.(deadline.aborted ? 'assertion-deadline-exceeded' : stage);
      throw Error('e2e-oauth2-browser-assertion-unavailable');
    }
  }
}
