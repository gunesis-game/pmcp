import {boundedToken} from './phase86-bounded-token.mjs';
import {continuity} from './phase86-continuity.mjs';

// Offline controller only; no live transport.
export async function run(io) {
  const evidence = { probes: [], cleanup: false, destroyed: false };
  let started = false, credentials, grant;
  let lastTime = -Infinity;
  const now = () => {
    const value = io.now();
    if (!Number.isFinite(value) || value < lastTime) throw Error('clock');
    lastTime = value;
    return value;
  };
  const dispatch = async target => {
    await io.waitUntil(target);
    const actual = now();
    if (actual < target || actual > target + 0.250) throw Error('schedule');
    return actual;
  };
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    try { grant = await boundedToken(io.tokenSignal(), signal => io.issue(signal)); }
    catch { throw Error('ambiguous-issuance'); }
    if (!grant || !Number.isFinite(grant.expiresIn)) throw Error('ambiguous-issuance');
    const t0 = now();
    if (!Buffer.isBuffer(grant.access) || !Buffer.isBuffer(grant.refresh)) throw Error('ambiguous-issuance');
    credentials = continuity(grant.access,grant.refresh);
    evidence.fingerprints = credentials.evidence();
    if (!Number.isFinite(grant.expiresIn) || grant.expiresIn < 600) throw Error('expiry');
    if (!credentials.check('access',grant.access)) throw Error('continuity');
    if (await io.baseline(grant.access) !== 'worker-admitted' || now() - t0 > 60) throw Error('baseline');
    // Per-identity S1: the independent runner confirms the issued session
    // before revocation is requested; r is still the request time below.
    if (await io.identify() !== true || now() - t0 > 120) throw Error('identify');
    const r = now(); // Contract: revocation request, not acknowledgement.
    if (r - t0 > 120 || await io.revoke() !== true) throw Error('revoke');
    if (now() - t0 > 120) throw Error('revoke-deadline');
    let first = null, consecutive = 0;
    for (const offset of [5,15,30,60,90,120]) {
      const dispatched = await dispatch(r + offset);
      if (!credentials.check('access',grant.access)) throw Error('continuity');
      const result = await io.probe(grant.access);
      if (now() >= t0 + grant.expiresIn - 300) throw Error('expiry-margin');
      evidence.probes.push({offset, dispatchedAfterRevocation:dispatched-r, result: ['access-rejected','worker-admitted'].includes(result) ? result : 'unexpected'});
      if (result === 'access-rejected') {
        first ??= now() - r;
        consecutive++;
      } else if (result !== 'worker-admitted' || first !== null) throw Error('probe');
      if (offset === 60 && (first === null || first > 60)) throw Error('deadline');
    }
    if (consecutive < 3) throw Error('sustained');
    evidence.refreshDispatchedAfterRevocation = await dispatch(r + 180) - r;
    if (!credentials.consumeRefresh(grant.refresh)) throw Error('continuity');
    let refresh;
    try { refresh = await boundedToken(io.tokenSignal(), signal => io.refresh(signal,grant.refresh)); }
    catch { throw Error('ambiguous-refresh'); }
    if (refresh === 'ambiguous' || refresh == null) throw Error('ambiguous-refresh');
    if (refresh !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch (error) {
    evidence.outcome = 'failed';
    evidence.ambiguous = ['ambiguous-issuance','ambiguous-refresh'].includes(error instanceof Error ? error.message : '');
    if (evidence.ambiguous) evidence.assessmentRequired = true;
  } finally {
    credentials?.dispose();
    if (Buffer.isBuffer(grant?.access)) grant.access.fill(0);
    if (Buffer.isBuffer(grant?.refresh)) grant.refresh.fill(0);
    if (started) {
      try { evidence.cleanup = await io.revoke() === true; } catch {}
      try { evidence.destroyed = await io.destroy() === true; } catch {}
      if (!evidence.cleanup || !evidence.destroyed) evidence.outcome = 'failed';
    }
  }
  return evidence;
}
