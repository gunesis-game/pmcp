// Qualification and live composition. No CLI, credential loading, or default authorization.
import {randomBytes, createHash} from 'node:crypto';
import {phase86Client, redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {listenForPhase86Code} from './phase86-callback.mjs';
import {scheduler} from './phase86-scheduler.mjs';
import {run} from './phase86-controller.mjs';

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
    async close() {
      erase();
      if (!browserStarted) return callbackClosed;
      cleanup ??= Promise.resolve().then(destroy).then(result => result === true, () => false);
      return (await cleanup) && callbackClosed;
    },
  };
}

// Qualification uses the registration and authorization operations only.
export async function qualifyPhase86Signin({preflight, authorizeBrowser, destroy, send,
  listen = listenForPhase86Code} = {}) {
  if (![preflight, authorizeBrowser, destroy, send, listen].every(fn => typeof fn === 'function')) {
    throw Error('phase86-signin-boundaries-required');
  }
  const {register, authorizationUrl} = phase86Client(send);
  const session = authorization({preflight, authorizeBrowser, destroy, listen, register, authorizationUrl});
  let received, cleaned;
  try {
    received = await session.prepare();
  } finally {
    cleaned = await session.close();
  }
  if (!received || !cleaned) throw Error('phase86-signin-qualification-failed');
  return {mode:'signin', callback:'received', code:'discarded-unexchanged', browser:'destroyed'};
}

// The caller must supply qualified browser, preflight and independent admin boundaries.
// identify and revoke are requests to the independent recovery runner (S1, S3).
export async function executePhase86({preflight, authorizeBrowser, identify, revoke, destroy}) {
  if (![preflight, authorizeBrowser, identify, revoke, destroy].every(fn => typeof fn === 'function')) {
    throw Error('live-boundaries-required');
  }
  const client = phase86Client(phase86Https());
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
      issue: signal => session.issue(client.exchange, signal),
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
