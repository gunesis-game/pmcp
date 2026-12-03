import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

// Offline controller only; no live transport.
async function boundedToken(io, operation) {
  const signal = io.tokenSignal();
  if (signal.aborted) throw Error('aborted');
  let listener;
  const abort = new Promise((_, reject) => {
    listener = () => reject(Error('aborted'));
    signal.addEventListener('abort', listener, {once:true});
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      if (signal.aborted) throw Error('aborted');
      return operation(signal);
    }), abort]);
  } finally { signal.removeEventListener('abort', listener); }
}
export async function run(io) {
  const evidence = { probes: [], cleanup: false, destroyed: false };
  let started = false, key, accessDigest, refreshDigest, grant;
  let lastTime = -Infinity;
  const now = () => {
    const value = io.now();
    if (!Number.isFinite(value) || value < lastTime) throw Error('clock');
    lastTime = value;
    return value;
  };
  const digest = (kind, value) => createHmac('sha256', key).update(kind).update('\0').update(value).digest();
  const matches = (kind, value, original) => {
    if (!Buffer.isBuffer(value)) return false;
    const candidate = digest(kind,value);
    try { return timingSafeEqual(candidate,original); } finally { candidate.fill(0); }
  };
  try {
    if (await io.preflight() !== true) throw Error('preflight');
    started = true;
    try { grant = await boundedToken(io, signal => io.issue(signal)); }
    catch { throw Error('ambiguous-issuance'); }
    if (!grant || !Number.isFinite(grant.expiresIn)) throw Error('ambiguous-issuance');
    const t0 = now();
    if (!Buffer.isBuffer(grant.access) || !Buffer.isBuffer(grant.refresh)) throw Error('ambiguous-issuance');
    key = randomBytes(32);
    accessDigest = digest('access',grant.access);
    refreshDigest = digest('refresh',grant.refresh);
    evidence.fingerprints = {access:accessDigest.subarray(0,16).toString('hex'),refresh:refreshDigest.subarray(0,16).toString('hex')};
    if (!Number.isFinite(grant.expiresIn) || grant.expiresIn < 600) throw Error('expiry');
    if (!matches('access',grant.access,accessDigest)) throw Error('continuity');
    if (await io.baseline(grant.access) !== 'worker-admitted' || now() - t0 > 60) throw Error('baseline');
    if (now() - t0 > 120 || await io.revoke() !== true) throw Error('revoke');
    const r = now();
    if (r - t0 > 120) throw Error('revoke-deadline');
    let first = null, consecutive = 0;
    for (const offset of [5,15,30,60,90,120]) {
      await io.waitUntil(r + offset);
      if (now() !== r + offset) throw Error('schedule');
      if (!matches('access',grant.access,accessDigest)) throw Error('continuity');
      const result = await io.probe(grant.access);
      if (now() >= t0 + grant.expiresIn - 300) throw Error('expiry-margin');
      evidence.probes.push({offset, result: ['access-rejected','worker-admitted'].includes(result) ? result : 'unexpected'});
      if (result === 'access-rejected') {
        first ??= now() - r;
        consecutive++;
      } else if (result !== 'worker-admitted' || first !== null) throw Error('probe');
      if (offset === 60 && (first === null || first > 60)) throw Error('deadline');
    }
    if (consecutive < 3) throw Error('sustained');
    await io.waitUntil(r + 180);
    if (now() !== r + 180) throw Error('schedule');
    if (!matches('refresh',grant.refresh,refreshDigest)) throw Error('continuity');
    let refresh;
    try { refresh = await boundedToken(io, signal => io.refresh(signal,grant.refresh)); }
    catch { throw Error('ambiguous-refresh'); }
    if (refresh === 'ambiguous' || refresh == null) throw Error('ambiguous-refresh');
    if (refresh !== 'invalid_grant') throw Error('refresh');
    evidence.outcome = 'simulated-pass';
  } catch (error) {
    evidence.outcome = 'failed';
    evidence.ambiguous = ['ambiguous-issuance','ambiguous-refresh'].includes(error instanceof Error ? error.message : '');
    if (evidence.ambiguous) evidence.assessmentRequired = true;
  } finally {
    key?.fill(0); accessDigest?.fill(0); refreshDigest?.fill(0);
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
