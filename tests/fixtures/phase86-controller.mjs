import {boundedToken} from './phase86-bounded-token.mjs';
import {continuity} from './phase86-continuity.mjs';

// Failure codes the controller itself raises; anything else is 'other', so no
// boundary exception text can reach the evidence (S6 projection).
export const failureCodes = ['preflight','ambiguous-issuance','expiry','continuity','baseline','identify',
  'revoke','revoke-deadline','schedule','expiry-margin','probe','deadline','sustained','ambiguous-refresh',
  'refresh','clock'];

// Probe dispatch schedule after the revocation request r, in seconds; each
// dispatch must land within the tolerance after its target. The signin
// qualification measures the same schedule on the hosted runner (Stage 3).
export const probeOffsets = [5, 15, 30, 60, 90, 120];
export const refreshOffset = 180;
export const dispatchTolerance = 0.250;

// Offline controller only; no live transport. io.utc (epoch ms, optional)
// stamps issuance and the revocation request for the S6 record.
export async function run(io) {
  const evidence = { probes: [], cleanup: false, destroyed: false, timing: {}, utc: {} };
  const stamp = key => {
    const value = io.utc?.();
    if (Number.isSafeInteger(value) && value > 0) evidence.utc[key] = value;
  };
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
    if (actual < target || actual > target + dispatchTolerance) throw Error('schedule');
    return actual;
  };
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    try { grant = await boundedToken(io.tokenSignal(), signal => io.issue(signal)); }
    catch { throw Error('ambiguous-issuance'); }
    if (!grant || !Number.isFinite(grant.expiresIn)) throw Error('ambiguous-issuance');
    const t0 = now();
    stamp('issued');
    if (!Buffer.isBuffer(grant.access) || !Buffer.isBuffer(grant.refresh)) throw Error('ambiguous-issuance');
    credentials = continuity(grant.access,grant.refresh);
    evidence.fingerprints = credentials.evidence();
    if (!Number.isFinite(grant.expiresIn) || grant.expiresIn < 600) throw Error('expiry');
    if (!credentials.check('access',grant.access)) throw Error('continuity');
    evidence.baseline = await io.baseline(grant.access);
    evidence.timing.baseline = now() - t0;
    if (evidence.baseline !== 'worker-admitted' || evidence.timing.baseline > 60) throw Error('baseline');
    // Per-identity S1: the independent runner confirms the issued session
    // before revocation is requested; r is still the request time below.
    if (await io.identify() !== true || now() - t0 > 120) throw Error('identify');
    evidence.timing.identified = now() - t0;
    const r = now(); // Contract: revocation request, not acknowledgement.
    stamp('revocationRequested');
    evidence.timing.revocationRequested = r - t0;
    if (r - t0 > 120 || await io.revoke() !== true) throw Error('revoke');
    evidence.timing.revocationAcknowledged = now() - r;
    if (now() - t0 > 120) throw Error('revoke-deadline');
    let first = null, consecutive = 0;
    for (const offset of probeOffsets) {
      const dispatched = await dispatch(r + offset);
      if (!credentials.check('access',grant.access)) throw Error('continuity');
      const result = await io.probe(grant.access);
      if (now() >= t0 + grant.expiresIn - 300) throw Error('expiry-margin');
      evidence.probes.push({offset, dispatchedAfterRevocation:dispatched-r, result: ['access-rejected','worker-admitted'].includes(result) ? result : 'unexpected'});
      if (result === 'access-rejected') {
        first ??= now() - r;
        evidence.timing.firstRejection = first;
        consecutive++;
      } else if (result !== 'worker-admitted' || first !== null) throw Error('probe');
      if (offset === 60 && (first === null || first > 60)) throw Error('deadline');
    }
    if (consecutive < 3) throw Error('sustained');
    evidence.refreshDispatchedAfterRevocation = await dispatch(r + refreshOffset) - r;
    if (!credentials.consumeRefresh(grant.refresh)) throw Error('continuity');
    let refresh;
    try { refresh = await boundedToken(io.tokenSignal(), signal => io.refresh(signal,grant.refresh)); }
    catch { throw Error('ambiguous-refresh'); }
    if (refresh === 'ambiguous' || refresh == null) throw Error('ambiguous-refresh');
    evidence.refresh = refresh;
    if (refresh !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch (error) {
    evidence.outcome = 'failed';
    const code = error instanceof Error ? error.message : '';
    evidence.failure = failureCodes.includes(code) ? code : 'other';
    evidence.ambiguous = ['ambiguous-issuance','ambiguous-refresh'].includes(error instanceof Error ? error.message : '');
    if (evidence.ambiguous) evidence.assessmentRequired = true;
  } finally {
    credentials?.dispose();
    if (Buffer.isBuffer(grant?.access)) grant.access.fill(0);
    if (Buffer.isBuffer(grant?.refresh)) grant.refresh.fill(0);
    if (started) {
      // S2: after an ambiguous issuance the grant is unknown here, so the
      // controller requests nothing. The recovery runner finds the run
      // unconfirmed and calls revoke_user once, then checks the sessions.
      if (evidence.failure !== 'ambiguous-issuance') {
        try { evidence.cleanup = await io.revoke() === true; } catch {}
      }
      try { evidence.destroyed = await io.destroy() === true; } catch {}
      if (!evidence.cleanup || !evidence.destroyed) evidence.outcome = 'failed';
    }
  }
  return evidence;
}
