import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {bundleDigest, bundleFiles, hostnamePlan, loadWrangler, secretNames, smokeVerdict, stageVars, workerMetadata} from '../../scripts/cicd/deploy.mjs';

const config = loadConfig();
const wrangler = loadWrangler();
const secrets = {TURSO_AUTH_TOKEN: 'write-token', TURSO_READ_ONLY_AUTH_TOKEN: 'read-token'};
const commit = 'a'.repeat(40);
const access = {audience: 'aud-rc', issuer: 'https://team.cloudflareaccess.com', main: 'worker.js', secrets, commit};

test('every stage names a Worker, hostname and database', () => {
  for (const [stage, settings] of Object.entries(config.stages)) {
    assert.match(settings.worker, /^pmcp(-rc)?$/, stage);
    assert.ok(settings.hostname.endsWith('.' + config.zone.name), stage);
    assert.equal(new URL(settings.database).protocol, 'turso:', stage);
  }
  assert.notEqual(config.stages.rc.database, config.stages.production.database);
});

test('stage values replace the build config, secrets are secret bindings only', () => {
  const metadata = workerMetadata(config, wrangler, 'rc', access);
  assert.deepEqual(metadata.annotations, {'workers/message': 'pmcp rc ' + commit, 'workers/tag': commit});
  assert.throws(() => workerMetadata(config, wrangler, 'rc', {...access, commit: 'abc'}), /full SHA/);
  const plain = Object.fromEntries(metadata.bindings.filter(b => b.type === 'plain_text').map(b => [b.name, b.text]));
  assert.equal(plain.PMCP_RESOURCE_URL, 'https://pmcp-rc.gunesis.net/mcp');
  assert.equal(plain.TURSO_DATABASE_URL, config.stages.rc.database);
  assert.equal(plain.PMCP_ACCESS_AUDIENCE, 'aud-rc');
  assert.equal(plain.PMCP_ACCESS_ISSUER, 'https://team.cloudflareaccess.com');
  for (const name of Object.keys(wrangler.vars)) assert.ok(name in plain, name);
  for (const name of stageVars) assert.ok(name in wrangler.vars, name);
  assert.deepEqual(metadata.bindings.filter(b => b.type === 'secret_text').map(b => b.name), secretNames);
  assert.ok(!secretNames.some(name => name in plain));
  assert.equal(metadata.main_module, 'worker.js');
  assert.equal(metadata.compatibility_date, wrangler.compatibility_date);
  assert.deepEqual(metadata.compatibility_flags, wrangler.compatibility_flags);
  assert.equal(metadata.observability.logs.invocation_logs, false);
  assert.equal(metadata.observability.redact_query_string, true);
});

test('missing or equal Turso tokens stop the deploy', () => {
  assert.throws(() => workerMetadata(config, wrangler, 'rc', {...access, secrets: {TURSO_AUTH_TOKEN: 'x'}}), /READ_ONLY/);
  assert.throws(() => workerMetadata(config, wrangler, 'rc', {...access, secrets: {TURSO_AUTH_TOKEN: 'x', TURSO_READ_ONLY_AUTH_TOKEN: 'x'}}), /differ/);
});

test('the bundle is read in a stable order and its digest covers names and bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pmcp-bundle-'));
  try {
    writeFileSync(join(dir, 'worker.js'), 'export default {}');
    writeFileSync(join(dir, 'chunk.js'), 'export const a = 1');
    writeFileSync(join(dir, 'worker.js.map'), '{}');
    writeFileSync(join(dir, 'README.md'), 'notes');
    const {main, files} = bundleFiles(dir, wrangler);
    assert.equal(main, 'worker.js');
    assert.deepEqual(files.map(f => f.name), ['chunk.js', 'worker.js']);
    assert.ok(files.every(f => f.type === 'application/javascript+module'));
    const digest = bundleDigest(files);
    assert.match(digest, /^[0-9a-f]{64}$/);
    writeFileSync(join(dir, 'chunk.js'), 'export const a = 2');
    assert.notEqual(bundleDigest(bundleFiles(dir, wrangler).files), digest);
    writeFileSync(join(dir, 'data.bin'), 'x');
    assert.throws(() => bundleFiles(dir, wrangler), /unexpected file/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('the deploy token may switch Bot Fight Mode', () => {
  assert.ok(config.tokens.profiles.deploy.zone.includes('Bot Management Write'));
  assert.equal(config.permanent.bot_management.fight_mode, true);
});

test('a missing custom domain is attached and a missing DNS record is repaired', () => {
  const proxied = [{type: 'AAAA', content: '100::', proxied: true}];
  assert.equal(hostnamePlan(undefined, [], 'pmcp-rc'), 'attach');
  assert.equal(hostnamePlan({service: 'other'}, proxied, 'pmcp-rc'), 'attach');
  assert.equal(hostnamePlan({service: 'pmcp-rc'}, proxied, 'pmcp-rc'), 'ok');
  assert.equal(hostnamePlan({service: 'pmcp-rc'}, [], 'pmcp-rc'), 'reattach');
  assert.equal(hostnamePlan({service: 'pmcp-rc'}, [{type: 'AAAA', content: '100::', proxied: false}], 'pmcp-rc'), 'reattach');
  assert.equal(hostnamePlan({service: 'pmcp-rc'}, [{type: 'TXT', content: 'x', proxied: true}], 'pmcp-rc'), 'reattach');
});

test('the smoke check passes only when Access answers', () => {
  const team = 'team.cloudflareaccess.com';
  assert.ok(smokeVerdict({status: 401, headers: {'www-authenticate': 'Bearer realm="x"'}, body: ''}, team).ok);
  assert.ok(smokeVerdict({status: 302, headers: {location: `https://${team}/cdn-cgi/access/login`}, body: ''}, team).ok);
  assert.ok(!smokeVerdict({status: 302, headers: {location: 'https://elsewhere.example/'}, body: ''}, team).ok);
  const worker = smokeVerdict({status: 503, headers: {}, body: 'Request unavailable.'}, team);
  assert.ok(!worker.ok && !worker.retry);
  const challenge = smokeVerdict({status: 403, headers: {'cf-mitigated': 'challenge'}, body: ''}, team);
  assert.ok(!challenge.ok && challenge.retry);
  assert.ok(smokeVerdict({status: 522, headers: {}, body: ''}, team).retry);
});
