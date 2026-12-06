import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import {composePromotionNote, composeRcNote, composeRollbackNote, promoted, promotionGate, rcPassed, records, rollbackTarget, rolledBack} from '../../scripts/cicd/promotion.mjs';

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const third = 'c'.repeat(40);
const bundle = 'd'.repeat(64);
const run = 'https://github.com/gunesis-game/pmcp/actions/runs/47664724761';
const env = {GITHUB_SHA: commit, GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '47664724761', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'gunesis-game/pmcp'};
const recorded = '2026-12-06T15:20:00.000Z';
const v1 = '11111111-2222-4333-8444-555555555555';
const v2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const v3 = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';

const ci = (sha = commit) => ['PMCP CI evidence v2', 'commit: ' + sha, 'ref: refs/heads/main', 'event: push', 'workflow: CI',
  `run: ${run} (attempt 1)`, 'recorded_utc: 2026-12-06T15:06:44.108Z', 'toolchain: node v26.13.1, pnpm 12.24.0',
  'tests: tests 381, pass 381, fail 0, cancelled 0, skipped 0, todo 0', 'audit (high): No known vulnerabilities found',
  'passed stages: build, unit tests, Linux integration tests, Windows integration tests'].join('\n') + '\n';
const claim = 'Gmail email claim (Access application token): gmail-email-claim';
const oauth = (mode, {sha = commit, runUrl = run, attempt = 2, drop} = {}) => {
  const lines = ['PMCP e2e-oauth2 evidence v1', 'commit: ' + sha, 'ref: refs/heads/main', 'event: push',
    'workflow: E2E · OAuth2 (release candidate)', `run: ${runUrl} (attempt ${attempt})`, 'mode: ' + mode,
    ...(mode === 'normal'
      ? ['outcome: pass', claim, 'MCP calls (tools/list, tools/call search_guide): mcp-calls-passed',
        'S1: observed', 'S2: not-exercised', 'S3: observed', 'S4: observed', 'S5: observed']
      : ['outcome: failed (ambiguous-issuance)', claim, 'drill: ambiguous-issuance (exchanged grant discarded unused)',
        'S2: observed (induced by the drill)']),
    'S6: recorded', 'live-acceptance: pending review'];
  return lines.filter(line => line !== drop).join('\n') + '\n';
};
const rc = (sha = commit) => composeRcNote({env: {...env, GITHUB_SHA: sha}, bundle, recorded});
const join = (...blocks) => blocks.join('\n');

test('a commit with every release-candidate record passes the gate with the tested bundle', () => {
  const note = join(ci(), oauth('normal'), oauth('s2-drill'), rc());
  assert.deepEqual(promotionGate(note, commit), {missing: [], bundle, run});
  assert.ok(rc().split('\n').includes(rcPassed));
});

test('the gate names every missing record and never accepts another commit or run', () => {
  const full = [ci(), oauth('normal'), oauth('s2-drill'), rc()];
  assert.match(promotionGate(join(...full.slice(1)), commit).missing.join(), /CI evidence/);
  assert.match(promotionGate(join(...full.slice(0, 3)), commit).missing.join(), /release-candidate record/);
  assert.match(promotionGate(join(ci(), oauth('normal'), rc()), commit).missing.join(), /e2e-oauth2/);
  assert.match(promotionGate(join(ci(), oauth('s2-drill'), rc()), commit).missing.join(), /e2e-oauth2/);
  // An e2e-oauth2 record without one of its mode's checks does not count.
  assert.match(promotionGate(join(ci(), oauth('normal', {drop: 'S4: observed'}), oauth('s2-drill'), rc()), commit).missing.join(), /e2e-oauth2/);
  assert.match(promotionGate(join(ci(), oauth('normal'), oauth('s2-drill', {drop: claim}), rc()), commit).missing.join(), /e2e-oauth2/);
  // Records of another run, or of another commit, do not count.
  const elsewhere = run.replace(/\d+$/, '1');
  assert.match(promotionGate(join(ci(), oauth('normal', {runUrl: elsewhere}), oauth('s2-drill'), rc()), commit).missing.join(), /e2e-oauth2/);
  assert.match(promotionGate(join(ci(), oauth('normal'), oauth('s2-drill'), rc(other)), commit).missing.join(), /release-candidate record/);
  assert.match(promotionGate(join(...full), other).missing.join(), /CI evidence/);
  assert.deepEqual(promotionGate(join(...full), 'A'.repeat(40)).missing.length, 1);
  assert.deepEqual(promotionGate(join(...full), commit, 'someone/else').missing.length, 1);
  // A record with a changed list of passed jobs does not count.
  assert.match(promotionGate(join(ci(), oauth('normal'), oauth('s2-drill'), rc().replace(rcPassed, 'passed: deploy rc')), commit).missing.join(), /release-candidate record/);
});

test('release-candidate records are written for main only and need a full SHA and digest', () => {
  assert.throws(() => composeRcNote({env: {...env, GITHUB_REF: 'refs/heads/other'}, bundle}), /main only/);
  assert.throws(() => composeRcNote({env, bundle: 'short'}), /sha256/);
  assert.throws(() => composeRcNote({env: {...env, GITHUB_SHA: 'abc'}, bundle}), /full SHA/);
  assert.throws(() => composeRcNote({env: {...env, GITHUB_REPOSITORY: 'someone/else'}, bundle}), /repository/);
});

test('records never merge fields across appended records', () => {
  const note = join(ci(), rc(), oauth('normal'));
  assert.equal(records(note, 'PMCP release-candidate evidence v1').length, 1);
  assert.equal(records(note, 'PMCP release-candidate evidence v1')[0].length, 6);
});

const promotion = sha => composePromotionNote({env, commit: sha, version: v1, bundle, tag: 'v0.1.7', recorded});
const rollback = (from, to) => composeRollbackNote({env, from, to, version: v1, recorded});

test('promotion and rollback records name their commit', () => {
  assert.ok(promoted(promotion(other), other));
  assert.ok(!promoted(promotion(other), commit));
  assert.ok(rolledBack(rollback(other, commit), other));
  assert.ok(!rolledBack(rollback(other, commit), commit));
  assert.throws(() => composePromotionNote({env, commit, version: v1, bundle, tag: '0.1.7', recorded}), /Invalid/);
  assert.throws(() => composeRollbackNote({env, from: commit, to: commit, version: v1, recorded}), /Invalid/);
});

test('rollback returns to the newest earlier promoted version, never to one it left', () => {
  const notes = {[other]: promotion(other), [third]: promotion(third)};
  const noteOf = sha => notes[sha] ?? '';
  const history = [{version: v1, commit}, {version: v2, commit: other}, {version: v3, commit: third}];
  assert.deepEqual(rollbackTarget(history, noteOf), {from: commit, to: other, version: v2});
  assert.deepEqual(rollbackTarget(history, noteOf, third), {from: commit, to: third, version: v3});
  // A version production was rolled back from is skipped unless asked for by commit.
  notes[other] += '\n' + rollback(other, third);
  assert.deepEqual(rollbackTarget(history, noteOf), {from: commit, to: third, version: v3});
  assert.deepEqual(rollbackTarget(history, noteOf, other), {from: commit, to: other, version: v2});
  // Only promoted versions, never the active commit, never an unknown one.
  assert.throws(() => rollbackTarget([{version: v1, commit}, {version: v2, commit: 'e'.repeat(40)}], noteOf), /no earlier promoted/);
  assert.throws(() => rollbackTarget(history, noteOf, commit), /already active/);
  assert.throws(() => rollbackTarget(history, noteOf, 'f'.repeat(40)), /no promoted production version/);
  assert.throws(() => rollbackTarget([{version: v1, commit: null}], noteOf), /no active version/);
  assert.throws(() => rollbackTarget([], noteOf), /no active version/);
});

const workflows = new URL('../../.github/workflows/', import.meta.url);
const workflow = name => readFileSync(new URL(name, workflows), 'utf8').replace(/\r\n/g, '\n');
const jobs = text => [...text.matchAll(/^  ([a-z0-9-]+):\n/gm)].map(m => m[1]);

test('only the promote pipeline deploys production, behind the gate and with the tested bundle', () => {
  for (const name of readdirSync(workflows).filter(file => file.endsWith('.yml'))) {
    const text = workflow(name);
    if (name !== 'promote.yml') assert.ok(!/stage: production/.test(text), name);
    if (name !== 'rollback.yml') assert.ok(!text.includes('deploy.mjs activate'), name);
  }
  const promote = workflow('promote.yml');
  assert.match(promote, /^on:\n  workflow_dispatch:\n/m);
  assert.deepEqual(jobs(promote.split('\njobs:\n')[1]), ['gate', 'configured', 'deploy', 'record', 'cleanup']);
  assert.match(promote, /  gate:\n    name: [^\n]+\n    if: github\.ref == 'refs\/heads\/main'\n/);
  assert.ok(promote.includes([
    '  deploy:', '    name: Deploy production', '    needs: [gate, configured]', '    permissions:', '      contents: read', '      actions: write', '    uses: ./.github/workflows/deploy.yml',
    '    with:', '      stage: production', '      commit: ${{ inputs.commit }}',
    '      bundle_sha256: ${{ needs.gate.outputs.bundle_sha256 }}'].join('\n')));
  assert.ok(promote.includes('node scripts/cicd/promotion.mjs gate "$COMMIT" "$GITHUB_REPOSITORY"'));
  assert.ok(promote.includes('node scripts/cicd/cloudflare-config.mjs check production'));
  const rollback = workflow('rollback.yml');
  assert.match(rollback, /  target:\n    name: [^\n]+\n    if: github\.ref == 'refs\/heads\/main'\n/);
  assert.ok(rollback.includes('node scripts/cicd/database-schema.mjs production verify'));
  // The release candidate records its evidence last, only after every job passed.
  assert.ok(workflow('release-candidate.yml').includes([
    '  record:', '    name: Record release-candidate evidence',
    '    needs: [usage, reset, deploy, integration, e2e-turso, e2e-oauth2, e2e-oauth2-s2-drill]', '    runs-on'].join('\n')));
});

