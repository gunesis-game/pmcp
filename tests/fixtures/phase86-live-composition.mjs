// Live composition only. No CLI, credential loading, or default authorization.
import {randomBytes, createHash} from 'node:crypto';
import {phase86Client, redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {listenForPhase86Code} from './phase86-callback.mjs';
import {scheduler} from './phase86-scheduler.mjs';
import {run} from './phase86-controller.mjs';

// The caller must supply qualified browser, preflight and independent admin
// boundaries. Until those exist there is deliberately no runnable live entry.
export async function executePhase86({preflight, authorizeBrowser, revoke, destroy}) {
  if (![preflight, authorizeBrowser, revoke, destroy].every(fn => typeof fn === 'function')) {
    throw Error('live-boundaries-required');
  }
  const client = phase86Client(phase86Https());
  const clock = scheduler();
  let callback, code, verifier, browserStarted = false;
  const erase = () => {
    callback?.close();
    code?.fill(0);
    verifier?.fill(0);
  };
  try {
    const evidence = await run({
      now: clock.now,
      waitUntil: clock.waitUntil,
      preflight: async () => {
        if (await preflight({redirect}) !== true) return false;
        try {
          const state = randomBytes(32).toString('base64url');
          verifier = randomBytes(32);
          const challenge = createHash('sha256').update(verifier.toString('base64url')).digest('base64url');
          callback = await listenForPhase86Code(state);
          await client.register(AbortSignal.timeout(30000));
          browserStarted = true;
          await authorizeBrowser(client.authorizationUrl(state, challenge), AbortSignal.timeout(180000));
          code = await callback.takeCode();
          return true;
        } catch {
          erase();
          return false;
        }
      },
      tokenSignal: () => AbortSignal.timeout(30000),
      issue: async signal => {
        try {
          // Browser sign-in can take minutes. Re-read approved state before exchange.
          if (await preflight({redirect}) !== true) throw Error('preflight-drift');
          return await client.exchange(code.toString(), verifier.toString('base64url'), signal);
        } finally { erase(); }
      },
      baseline: access => client.probe(access),
      probe: access => client.probe(access),
      refresh: (signal, original) => client.refresh(original, signal),
      revoke,
      destroy: async () => {
        erase();
        const result = await destroy();
        browserStarted = false;
        return result === true;
      }
    });
    // The controller's simulated-pass label is deliberately not promoted to
    // live acceptance: independent evidence and disclosure review are required.
    return {mode:'live-composition', evidence};
  } finally {
    erase();
    if (browserStarted) await destroy();
  }
}
