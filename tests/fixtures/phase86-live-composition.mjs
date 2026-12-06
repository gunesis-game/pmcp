// Qualification and live composition. No CLI, credential loading, or default authorization.
import {randomBytes, createHash} from 'node:crypto';
import {phase86Client, redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {listenForPhase86Code} from './phase86-callback.mjs';
import {scheduler} from './phase86-scheduler.mjs';
import {run, probeOffsets, refreshOffset, dispatchTolerance} from './phase86-controller.mjs';

function authorization({preflight, authorizeBrowser, destroy, listen, register, authorizationUrl}) {
  let callback, code, verifier, cleanup;
  let attempted = false;
  let browserStarted = false;
  let callbackClosed = true;

  function erase() {
    code?.fill(0);
    verifier?.fill(0);
    code = undefined;
    verifier = undefined;
    const listener = callback;
    callback = undefined;
    try {
      listener?.close();
    } catch {
      callbackClosed = false;
    }
  }

  return {
    async prepare() {
      if (attempted) return false;
      attempted = true;
      try {
        if (await preflight({redirect}) !== true) return false;
        const signal = AbortSignal.timeout(180000);
        const state = randomBytes(32).toString('base64url');
        verifier = randomBytes(32);
        const challenge = createHash('sha256').update(verifier.toString('base64url')).digest('base64url');
        callback = await listen(state, {signal});
        await register(AbortSignal.any([signal, AbortSignal.timeout(30000)]));
        signal.throwIfAborted();
        browserStarted = true;
        await authorizeBrowser(authorizationUrl(state, challenge), signal);
        const received = await callback.takeCode();
        if (!Buffer.isBuffer(received) || received.length === 0) throw Error('callback-unavailable');
        code = received;
        return true;
      } catch {
        erase();
        return false;
      }
    },
    async issue(exchange, signal) {
      try {
        // Browser sign-in can take minutes. Re-read approved state before exchange.
        if (!Buffer.isBuffer(code) || !verifier || await preflight({redirect}) !== true) {
          throw Error('preflight-drift');
        }
        return await exchange(code.toString(), verifier.toString('base64url'), signal);
      } finally {
        erase();
      }
    },
    // Signin qualification: drop the code and verifier as soon as the callback is proven.
    discard() {
      erase();
    },
    async close() {
      erase();
      if (!browserStarted) return callbackClosed;
      cleanup ??= Promise.resolve().then(destroy).then(result => result === true, () => false);
      return (await cleanup) && callbackClosed;
    },
  };
}

// Stage 3 (#5): the live run's dispatch schedule, measured on this runner with the
// live scheduler and the controller's tolerance. No request is sent at the dispatches.
export async function measureDispatch(clock = scheduler(), offsets = [...probeOffsets, refreshOffset]) {
  const r = clock.now();
  let latest = 0;
  for (const offset of offsets) {
    const target = r + offset;
    await clock.waitUntil(target);
    const actual = clock.now();
    if (!(actual >= target && actual <= target + dispatchTolerance)) throw Error('schedule');
    latest = Math.max(latest, actual - target);
  }
  return {dispatches:offsets.length, maxLatenessMs:Math.ceil(latest * 1000)};
}

// Qualification uses the registration and authorization operations only. After the
// callback (Stage 3, #5) it checks the Access application token's email claim, then
// measures the live dispatch schedule with the browser still open, as in a live run.
export async function qualifyPhase86Signin({preflight, authorizeBrowser, destroy, send, inspectAssertion,
  listen = listenForPhase86Code, clock = scheduler(), report} = {}) {
  if (![preflight, authorizeBrowser, destroy, send, inspectAssertion, listen].every(fn => typeof fn === 'function')) {
    throw Error('phase86-signin-boundaries-required');
  }
  const {register, authorizationUrl} = phase86Client(send);
  const session = authorization({preflight, authorizeBrowser, destroy, listen, register, authorizationUrl});
  let received, cleaned, assertion, dispatch;
  try {
    received = await session.prepare();
    if (received) {
      session.discard();
      assertion = await inspectAssertion(AbortSignal.timeout(60000));
    }
    if (assertion === 'gmail-email-claim') {
      try {
        dispatch = await measureDispatch(clock);
        report?.('dispatch-timing-within-250ms');
      } catch {
        report?.('dispatch-timing-late');
      }
    }
  } catch {
    // Boundary failures are reported by the boundary; cleanup still runs below.
  } finally {
    cleaned = await session.close();
  }
  if (!received || !cleaned || assertion !== 'gmail-email-claim' || !dispatch) {
    throw Error('phase86-signin-qualification-failed');
  }
  return {mode:'signin', callback:'received', code:'discarded-unexchanged', browser:'destroyed',
    assertion, dispatch};
}

// The caller must supply qualified browser, preflight and independent admin boundaries.
// identify and revoke are requests to the independent recovery runner (S1, S3).
// S2 drill (#5): the code is exchanged once for real, so Cloudflare issues a
// grant, but the response is dropped unused and issuance is treated as
// ambiguous. The controller never holds the grant's credentials.
export const discardIssuance = exchange => async (...args) => {
  try {
    const grant = await exchange(...args);
    grant?.access?.fill?.(0);
    grant?.refresh?.fill?.(0);
  } catch {}
  throw Error('ambiguous-issuance');
};

export async function executePhase86({preflight, authorizeBrowser, identify, revoke, destroy, drill}) {
  if (![preflight, authorizeBrowser, identify, revoke, destroy].every(fn => typeof fn === 'function')) {
    throw Error('live-boundaries-required');
  }
  if (drill !== undefined && drill !== 'ambiguous-issuance') throw Error('live-drill-rejected');
  const client = phase86Client(phase86Https());
  const exchange = drill ? discardIssuance(client.exchange) : client.exchange;
  const clock = scheduler();
  const session = authorization({preflight, authorizeBrowser, destroy, listen:listenForPhase86Code,
    register:client.register, authorizationUrl:client.authorizationUrl});

  try {
    const evidence = await run({
      now: clock.now,
      utc: () => Date.now(),
      waitUntil: clock.waitUntil,
      preflight: session.prepare,
      tokenSignal: () => AbortSignal.timeout(30000),
      issue: signal => session.issue(exchange, signal),
      baseline: access => client.probe(access),
      probe: access => client.probe(access),
      identify,
      refresh: (signal, original) => client.refresh(original, signal),
      revoke,
      destroy: session.close,
    });
    // Projected for S6 by scripts/phase86-live-evidence.mjs; acceptance only after review.
    return {mode:'live-composition', evidence, client:client.registration()};
  } finally {
    await session.close();
  }
}
