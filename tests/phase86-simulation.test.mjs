import { test } from 'node:test';
import assert from 'node:assert/strict';

// Phase 86 simulation only. No network, credentials, timers or live adapter.
const offsets = [5, 15, 30, 60, 90, 120];
function assess(e) {
  if (!Number.isFinite(e.clockOffset) || Math.abs(e.clockOffset) > 2 ||
      !Number.isFinite(e.expiresIn) || e.expiresIn < 600) return 'preflight-failed';
  if (e.ambiguous || e.registrations !== 1 || e.exchanges !== 1 ||
      e.refreshAttempts !== 1 || e.retries !== 0) return 'issuance-failed';
  if (!e.baselineAdmitted || !Number.isFinite(e.baselineAt) ||
      e.baselineAt < 0 || e.baselineAt > 60) return 'baseline-failed';
  if (!e.revoked || !Number.isFinite(e.revokedAt) ||
      e.revokedAt < e.baselineAt || e.revokedAt > 120) return 'revocation-failed';
  if (!Array.isArray(e.probes) || e.probes.length !== offsets.length) return 'probe-failed';
  let first = null, consecutive = 0;
  for (const [i,p] of e.probes.entries()) {
    if (p.offset !== offsets[i] || !Number.isFinite(p.finishedAt) ||
        p.finishedAt < e.revokedAt + p.offset ||
        p.finishedAt >= e.expiresIn - 300) return 'probe-failed';
    if (p.result === 'access-rejected') {
      first ??= p.offset;
      consecutive++;
    } else if (p.result === 'worker-admitted' && first === null) {
      consecutive = 0;
    } else return 'probe-failed';
  }
  if (first === null || first > 60 || consecutive < 3) return 'probe-failed';
  if (e.refreshOffset !== 180 || e.refreshResult !== 'invalid_grant' ||
      !e.originalRefresh) return 'refresh-failed';
  if (!e.cleanupRevoked || !e.credentialsDestroyed || !e.inventoryUpdated ||
      !e.disclosureReviewed) return 'cleanup-failed';
  return 'simulated-pass';
}
function fixture() {
  return { clockOffset: 0, expiresIn: 900, registrations: 1, exchanges: 1,
    refreshAttempts: 1, retries: 0, ambiguous: false, baselineAdmitted: true,
    baselineAt: 10, revoked: true, revokedAt: 20,
    probes: offsets.map(offset => ({offset, finishedAt: 20 + offset,
      result: offset < 60 ? 'worker-admitted' : 'access-rejected'})),
    refreshOffset: 180, refreshResult: 'invalid_grant', originalRefresh: true,
    cleanupRevoked: true, credentialsDestroyed: true, inventoryUpdated: true,
    disclosureReviewed: true };
}
test('Phase 86 simulated acceptance at rejection deadline', () => {
  assert.equal(assess(fixture()), 'simulated-pass');
});
for (const [name, change, expected] of [
  ['clock offset', e => e.clockOffset = 2.01, 'preflight-failed'],
  ['short lifetime', e => e.expiresIn = 599, 'preflight-failed'],
  ['ambiguous issuance', e => e.ambiguous = true, 'issuance-failed'],
  ['retry', e => e.retries = 1, 'issuance-failed'],
  ['extra registration', e => e.registrations = 2, 'issuance-failed'],
  ['extra exchange', e => e.exchanges = 2, 'issuance-failed'],
  ['extra refresh', e => e.refreshAttempts = 2, 'issuance-failed'],
  ['baseline denied', e => e.baselineAdmitted = false, 'baseline-failed'],
  ['late baseline', e => e.baselineAt = 61, 'baseline-failed'],
  ['failed revocation', e => e.revoked = false, 'revocation-failed'],
  ['late revocation', e => e.revokedAt = 121, 'revocation-failed'],
  ['late first rejection', e => e.probes[3].result = 'worker-admitted', 'probe-failed'],
  ['readmission', e => e.probes[4].result = 'worker-admitted', 'probe-failed'],
  ['unexpected response', e => e.probes[0].result = 'unknown', 'probe-failed'],
  ['missing probe', e => e.probes.pop(), 'probe-failed'],
  ['expiry margin', e => e.probes[5].finishedAt = 600, 'probe-failed'],
  ['refresh success', e => e.refreshResult = 'success', 'refresh-failed'],
  ['different refresh', e => e.originalRefresh = false, 'refresh-failed'],
  ['cleanup failure', e => e.cleanupRevoked = false, 'cleanup-failed'],
  ['credential destruction unverified', e => e.credentialsDestroyed = false, 'cleanup-failed'],
  ['inventory not updated', e => e.inventoryUpdated = false, 'cleanup-failed'],
  ['disclosure review missing', e => e.disclosureReviewed = false, 'cleanup-failed'],
]) {
  test('Phase 86 rejects ' + name, () => {
    const e = fixture(); change(e); assert.equal(assess(e), expected);
  });
}
