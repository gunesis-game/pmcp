// Qualification and live composition. No CLI, credential loading, or default authorization.
import {randomBytes, createHash} from 'node:crypto';
import {phase86Client, redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {listenForPhase86Code} from './phase86-callback.mjs';
import {scheduler} from './phase86-scheduler.mjs';
import {run} from './phase86-controller.mjs';

function authorization({preflight, authorizeBrowser, destroy, listen, register, authorizationUrl, inspectAssertion, observed = {}}) {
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
        // e2e-oauth2: the signed-in browser's Access application token must carry
        // the test identity's Gmail email claim under the Worker's rules.
        if (inspectAssertion) {
          observed.assertion = await inspectAssertion(AbortSignal.timeout(60000));
          if (observed.assertion !== 'gmail-email-claim') throw Error('assertion');
        }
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

export async function executePhase86({preflight, authorizeBrowser, identify, revoke, destroy, drill, inspectAssertion}) {
  if (![preflight, authorizeBrowser, identify, revoke, destroy, inspectAssertion].every(fn => typeof fn === 'function')) {
    throw Error('live-boundaries-required');
  }
  const observed = {};
  if (drill !== undefined && drill !== 'ambiguous-issuance') throw Error('live-drill-rejected');
  const client = phase86Client(phase86Https());
  const exchange = drill ? discardIssuance(client.exchange) : client.exchange;
  const clock = scheduler();
  const session = authorization({preflight, authorizeBrowser, destroy, listen:listenForPhase86Code,
    register:client.register, authorizationUrl:client.authorizationUrl, inspectAssertion, observed});
  // Baseline: a real MCP initialize admitted by the Worker, then real tool calls.
  const baseline = async access => {
    const result = await client.probe(access);
    if (result !== 'worker-admitted') return result;
    observed.mcp = await client.calls(access);
    return observed.mcp === 'mcp-calls-passed' ? result : 'mcp-calls-failed';
  };

  try {
    const evidence = await run({
      now: clock.now,
      utc: () => Date.now(),
      waitUntil: clock.waitUntil,
      preflight: session.prepare,
      tokenSignal: () => AbortSignal.timeout(30000),
      issue: signal => session.issue(exchange, signal),
      baseline,
      probe: access => client.probe(access),
      identify,
      refresh: (signal, original) => client.refresh(original, signal),
      revoke,
      destroy: session.close,
    });
    // Projected for S6 by scripts/phase86-live-evidence.mjs; acceptance only after review.
    return {mode:'live-composition', evidence, client:client.registration(),
      assertion:observed.assertion, mcp:observed.mcp};
  } finally {
    await session.close();
  }
}
