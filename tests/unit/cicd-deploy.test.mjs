import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {bundleDigest, bundleFiles, deploymentHistory, discoveryVerdict, healthFailures, hostnamePlan, loadWrangler, secretNames, smokeVerdict, stageVars, workerMetadata} from '../../scripts/cicd/deploy.mjs';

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
  for (const name of stageVars) assert.ok(!(name in wrangler.vars), name);
  const stale = {...wrangler, vars: {...wrangler.vars, TURSO_DATABASE_URL: config.stages.production.database}};
  assert.throws(() => workerMetadata(config, stale, 'rc', access), /set per stage/);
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

test('discovery passes only for metadata naming the stage resource and the Access team domain', () => {
  const expect = {resource: 'https://pmcp.gunesis.net/mcp', authDomain: 'team.cloudflareaccess.com'};
  const answer = (body, status = 200, contentType = 'application/json; charset=utf-8') => discoveryVerdict({status, contentType, body: JSON.stringify(body)}, expect);
  assert.ok(answer({resource: expect.resource, authorization_servers: ['https://team.cloudflareaccess.com']}).ok);
  assert.ok(!answer({resource: 'https://pmcp-rc.gunesis.net/mcp', authorization_servers: ['https://team.cloudflareaccess.com']}).ok);
  assert.ok(!answer({resource: expect.resource, authorization_servers: []}).ok);
  assert.ok(!answer({resource: expect.resource, authorization_servers: ['https://team.cloudflareaccess.com', 'https://elsewhere.example']}).ok);
  assert.ok(!answer({resource: expect.resource, authorization_servers: ['http://team.cloudflareaccess.com']}).ok);
  assert.ok(!answer({resource: expect.resource, authorization_servers: ['https://team.cloudflareaccess.com']}, 302).ok);
  assert.ok(!answer({resource: expect.resource, authorization_servers: ['https://team.cloudflareaccess.com']}, 200, 'text/html').ok);
  assert.ok(!discoveryVerdict({status: 200, contentType: 'application/json', body: 'not json'}, expect).ok);
  // A failure shows the public metadata values it saw, for diagnosis.
  assert.match(answer({resource: 'https://other.example/', authorization_servers: ['https://team.cloudflareaccess.com']}).detail, /other.example/);
});

const version = (id, tag, resource = 'https://pmcp.gunesis.net/mcp') => ({id, annotations: {'workers/tag': tag},
  resources: {bindings: [{type: 'plain_text', name: 'PMCP_RESOURCE_URL', text: resource}]}});
const v1 = '11111111-2222-4333-8444-555555555555';
const v2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';

test('the live Worker is healthy only with the commit\'s version alone at 100% and workers.dev off', () => {
  const resource = 'https://pmcp.gunesis.net/mcp';
  const live = {deployment: {versions: [{version_id: v1, percentage: 100}]}, version: version(v1, commit),
    subdomain: {enabled: false, previews_enabled: false}};
  assert.deepEqual(healthFailures(live, {commit, resource}), []);
  assert.ok(healthFailures({...live, version: version(v1, 'b'.repeat(40))}, {commit, resource}).length);
  assert.ok(healthFailures({...live, version: version(v1, commit, 'https://pmcp-rc.gunesis.net/mcp')}, {commit, resource}).length);
  assert.ok(healthFailures({...live, deployment: {versions: [{version_id: v1, percentage: 50}, {version_id: v2, percentage: 50}]}}, {commit, resource}).length);
  assert.ok(healthFailures({...live, deployment: {versions: [{version_id: v2, percentage: 100}]}}, {commit, resource}).length);
  assert.ok(healthFailures({...live, subdomain: {enabled: true, previews_enabled: false}}, {commit, resource}).length);
  assert.ok(healthFailures({}, {commit, resource}).length);
});

test('deployment history lists single-version deployments with their commits, newest first', () => {
  const deployments = [{versions: [{version_id: v1, percentage: 100}]}, {versions: [{version_id: v1, percentage: 50}, {version_id: v2, percentage: 50}]},
    {versions: [{version_id: v2, percentage: 100}]}];
  const versions = new Map([[v1, version(v1, commit)], [v2, version(v2, 'b'.repeat(40))]]);
  assert.deepEqual(deploymentHistory(deployments, versions), [{version: v1, commit}, {version: v2, commit: 'b'.repeat(40)}]);
  assert.deepEqual(deploymentHistory([{versions: [{version_id: v1, percentage: 100}]}], new Map()), [{version: v1, commit: null}]);
});
