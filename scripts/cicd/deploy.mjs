import {createHash} from 'node:crypto';
import {appendFileSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {basename, extname, join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {cloudflare, loadConfig, requireToken} from './cloudflare-api.mjs';

// Deploys a stored Worker bundle to one stage (#24). GitHub builds once; this
// uploads the exact bundle through the Cloudflare API, so production later gets
// the bundle the release candidate tested.
//   deploy <stage> <bundle-dir> <commit>
//                                 uploads the bundle as the stage's Worker with its
//                                 settings (refusing a bundle whose sha256 differs from
//                                 EXPECTED_BUNDLE_SHA256 when set: promotion deploys the
//                                 bundle the release candidate tested), turns workers.dev off and attaches the
//                                 stage hostname as a custom domain; if the zone has
//                                 no proxied DNS record for it, the domain is detached
//                                 and attached again so Cloudflare recreates the record
//   smoke <stage> <commit>        read-only: the hostname is served and fronted by Access,
//                                 Access publishes the resource's discovery metadata, and
//                                 the active deployment is the commit's version at 100%
//                                 with workers.dev off; no sign-in, no writes
//   history <stage>               prints the stage's deployments as [{version, commit}],
//                                 newest first (rollback picks its target from them)
//   activate <stage> <version>    deploys an existing version at 100% (rollback)
//   bot-fight off|on              Bot Fight Mode is a temporary setting: off only for
//                                 the smoke check, back on in an always() step, the
//                                 final job, or the sweeper's cloudflare-config restore
// wrangler.json holds only what every stage shares: the entry, compatibility,
// observability and the database allowances. The stage values (resource URL,
// database, Access application) come from cicd/cloudflare.json and the stage's
// Access application; workers.dev, previews and the custom domain are set by
// the deploy below. Turso tokens come from the environment and are sent only
// as secret bindings.

const contentTypes = {'.js': 'application/javascript+module', '.mjs': 'application/javascript+module', '.wasm': 'application/wasm'};
const skipped = new Set(['.map', '.md']);
export const stageVars = ['PMCP_RESOURCE_URL', 'TURSO_DATABASE_URL', 'PMCP_ACCESS_AUDIENCE', 'PMCP_ACCESS_ISSUER'];
export const secretNames = ['TURSO_AUTH_TOKEN', 'TURSO_READ_ONLY_AUTH_TOKEN'];

export function loadWrangler(path = new URL('../../wrangler.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// The bundle's files in a stable order, with the module Wrangler emitted for the entry.
export function bundleFiles(dir, wrangler) {
  const main = basename(wrangler.main, extname(wrangler.main)) + '.js';
  const files = readdirSync(dir).filter(name => statSync(join(dir, name)).isFile() && !skipped.has(extname(name))).sort();
  for (const name of files) if (!contentTypes[extname(name)]) throw Error(`unexpected file in the bundle: ${name}`);
  if (!files.includes(main)) throw Error(`the bundle has no ${main}`);
  return {main, files: files.map(name => ({name, type: contentTypes[extname(name)], bytes: readFileSync(join(dir, name))}))};
}

export function bundleDigest(files) {
  const hash = createHash('sha256');
  for (const file of files) hash.update(`${file.name}\0${file.bytes.length}\0`).update(file.bytes);
  return hash.digest('hex');
}

// The version is annotated with the commit it was built from, so e2e-oauth2's
// preflight can prove the active version is the commit under test.
export function workerMetadata(config, wrangler, stage, {audience, issuer, main, secrets, commit}) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw Error('the commit under deploy must be a full SHA');
  const settings = config.stages[stage];
  const vars = {...wrangler.vars,
    PMCP_RESOURCE_URL: `https://${settings.hostname}/mcp`,
    TURSO_DATABASE_URL: settings.database,
    PMCP_ACCESS_AUDIENCE: audience,
    PMCP_ACCESS_ISSUER: issuer};
  for (const name of stageVars) if (name in (wrangler.vars ?? {})) throw Error(`${name} is set per stage; remove it from wrangler.json`);
  for (const name of secretNames) {
    if (typeof secrets[name] !== 'string' || !secrets[name]) throw Error(`${name} is missing`);
    if (name in vars) throw Error(`${name} must not be a plain var`);
  }
  if (secrets.TURSO_AUTH_TOKEN === secrets.TURSO_READ_ONLY_AUTH_TOKEN) throw Error('the Turso tokens must differ');
  const logs = wrangler.observability?.logs ?? {};
  return {
    main_module: main,
    compatibility_date: wrangler.compatibility_date,
    compatibility_flags: wrangler.compatibility_flags ?? [],
    bindings: [
      ...Object.entries(vars).map(([name, text]) => ({type: 'plain_text', name, text: String(text)})),
      ...secretNames.map(name => ({type: 'secret_text', name, text: secrets[name]})),
    ],
    observability: {
      enabled: logs.enabled === true,
      head_sampling_rate: 1,
      logs: {enabled: logs.enabled === true, invocation_logs: logs.invocation_logs === true, persist: true},
      traces: {enabled: wrangler.observability?.traces?.enabled === true},
      redact_query_string: wrangler.observability?.redact_query_string === true,
    },
    tags: [`stage:${stage}`],
    annotations: {'workers/message': `pmcp ${stage} ${commit}`, 'workers/tag': commit},
  };
}

// What the deploy must do so the hostname is the Worker's custom domain and the
// zone holds the proxied DNS record Cloudflare manages for it.
export function hostnamePlan(domain, records, worker) {
  if (!domain) return 'attach';
  if (domain.service !== worker) return 'attach';
  return records.some(r => r.proxied === true && ['A', 'AAAA', 'CNAME'].includes(r.type)) ? 'ok' : 'reattach';
}

// The hostname must answer, and Access, not the Worker, must answer an
// unauthenticated request: 401 with a challenge, or a redirect to the team domain.
export function smokeVerdict({status, headers, body}, authDomain) {
  const location = headers.location ?? '';
  if (status === 401 && headers['www-authenticate']) return {ok: true, detail: 'Access answered 401 with a challenge'};
  if ([301, 302, 303, 307].includes(status)) {
    let host = '';
    try { host = new URL(location).hostname; } catch {}
    if (host === authDomain) return {ok: true, detail: `Access redirected to ${authDomain}`};
  }
  // Bot Fight Mode is turned off just before the check; a challenge can outlast that briefly.
  if (headers['cf-mitigated'] === 'challenge') return {ok: false, detail: 'Bot Fight Mode challenged the request', retry: true};
  if ((body ?? '').startsWith('Request unavailable.')) return {ok: false, detail: `the Worker answered ${status} without Access in front`, retry: false};
  return {ok: false, detail: `unexpected HTTP ${status}`, retry: true};
}

// Access publishes the resource's protected-resource metadata (RFC 9728) at a
// well-known URL on the stage hostname; it must name the stage's resource and the
// Access team domain as its authorization server.
export function discoveryVerdict({status, contentType, body}, {resource, authDomain}) {
  if (status !== 200 || !/^application\/json\b/.test(contentType ?? '')) return {ok: false, detail: `metadata HTTP ${status} (${contentType ?? 'no content type'})`};
  let metadata;
  try { metadata = JSON.parse(body); } catch { return {ok: false, detail: 'metadata is not JSON'}; }
  const servers = Array.isArray(metadata?.authorization_servers) ? metadata.authorization_servers : [];
  const hosts = servers.map(value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.hostname : ''; } catch { return ''; } });
  const seen = `resource ${JSON.stringify(metadata?.resource)}, authorization_servers ${JSON.stringify(servers).slice(0, 300)}`;
  if (metadata?.resource !== resource) return {ok: false, detail: `metadata names another resource: ${seen}`};
  if (!hosts.length || hosts.some(host => host !== authDomain)) return {ok: false, detail: `metadata names another authorization server: ${seen}`};
  return {ok: true, detail: `discovery metadata names ${resource} and ${authDomain}`};
}

const binding = (version, name) => (version?.resources?.bindings ?? []).filter(item => item?.name === name).map(item => item.text);

// The stage's live Worker: one deployment at 100%, the commit's version, the
// stage's resource bound, workers.dev and previews off. Empty means healthy.
export function healthFailures({deployment, version, subdomain}, {commit, resource}) {
  const failures = [];
  const only = deployment?.versions?.length === 1 ? deployment.versions[0] : undefined;
  if (only?.percentage !== 100 || !version?.id || version.id !== only.version_id) failures.push('one version at 100%');
  if (version?.annotations?.['workers/tag'] !== commit) failures.push('the active version is the commit');
  const bound = binding(version, 'PMCP_RESOURCE_URL');
  if (bound.length !== 1 || bound[0] !== resource) failures.push('the version is bound to the stage resource');
  if (subdomain?.enabled !== false || subdomain?.previews_enabled !== false) failures.push('workers.dev and previews off');
  return failures;
}

// The stage's single-version deployments, newest first, with the commit each
// version was built from.
export function deploymentHistory(deployments, versions) {
  return (deployments ?? []).filter(d => d?.versions?.length === 1 && d.versions[0].percentage === 100)
    .map(d => ({version: d.versions[0].version_id, commit: versions.get(d.versions[0].version_id)?.annotations?.['workers/tag'] ?? null}));
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function summary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.join('\n') + '\n');
}

async function accessSettings(api, config, stage) {
  const account = `/accounts/${config.account_id}`;
  const name = config.stages[stage].access_application;
  const app = (await api.list(`${account}/access/apps`)).find(a => a.name === name);
  if (!app?.aud) throw Error(`Access application "${name}" not found: run Configure Cloudflare for ${stage} first`);
  const organization = await api.get(`${account}/access/organizations`);
  if (!organization?.auth_domain) throw Error('the Access organization has no auth domain');
  return {audience: app.aud, issuer: `https://${organization.auth_domain}`, authDomain: organization.auth_domain};
}

async function deploy(api, config, stage, dir, commit) {
  const wrangler = loadWrangler();
  const settings = config.stages[stage];
  const account = `/accounts/${config.account_id}`;
  const {main, files} = bundleFiles(dir, wrangler);
  const digest = bundleDigest(files);
  const expected = process.env.EXPECTED_BUNDLE_SHA256;
  if (expected && expected !== digest) throw Error(`the bundle's sha256 ${digest} is not the release candidate's ${expected}`);
  output('bundle_sha256', digest);
  const access = await accessSettings(api, config, stage);
  const secrets = Object.fromEntries(secretNames.map(name => [name, process.env[name]]));
  const metadata = workerMetadata(config, wrangler, stage, {...access, main, secrets, commit});
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], {type: 'application/json'}));
  for (const file of files) form.append(file.name, new Blob([file.bytes], {type: file.type}), file.name);
  await api.request('PUT', `${account}/workers/scripts/${settings.worker}`, {body: form});
  console.log(`Uploaded ${settings.worker}: ${files.length} module(s), bundle sha256 ${digest}`);
  await api.post(`${account}/workers/scripts/${settings.worker}/subdomain`, {enabled: false, previews_enabled: false});
  console.log('workers.dev and preview URLs off');
  const records = () => api.list(`/zones/${config.zone.id}/dns_records`, {name: settings.hostname});
  const attach = () => api.put(`${account}/workers/domains`, {hostname: settings.hostname, service: settings.worker, zone_id: config.zone.id});
  const domain = (await api.list(`${account}/workers/domains`, {hostname: settings.hostname})).find(d => d.hostname === settings.hostname);
  const plan = hostnamePlan(domain, await records(), settings.worker);
  if (plan === 'ok') console.log(`Custom domain ${settings.hostname} already attached, DNS record present`);
  else if (plan === 'attach') { await attach(); console.log(`Custom domain ${settings.hostname} attached`); }
  else {
    await api.request('DELETE', `${account}/workers/domains/${domain.id}`);
    await attach();
    console.log(`Custom domain ${settings.hostname} had no DNS record: detached and attached again`);
  }
  if (hostnamePlan({service: settings.worker}, await records(), settings.worker) !== 'ok') {
    throw Error(`the zone has no proxied DNS record for ${settings.hostname}`);
  }
  console.log(`DNS record for ${settings.hostname} present and proxied`);
  summary([`### Deployed ${settings.worker} (${stage})`, '', `- Commit: \`${process.env.GITHUB_SHA ?? 'local'}\``,
    `- Bundle sha256: \`${digest}\``, `- Modules: ${files.map(f => `\`${f.name}\``).join(', ')}`,
    `- Hostname: \`${settings.hostname}\`, Access audience from "${settings.access_application}"`, '']);
}

async function smoke(api, config, stage, commit, {attempts = 18, wait = sleep} = {}) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw Error('the smoke check needs the full commit SHA');
  const settings = config.stages[stage];
  const {authDomain} = await accessSettings(api, config, stage);
  const url = `https://${settings.hostname}/mcp`;
  let verdict;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(15000), headers: {Accept: 'application/json'}});
      const body = (await response.text()).slice(0, 200);
      verdict = smokeVerdict({status: response.status, headers: Object.fromEntries(response.headers), body}, authDomain);
    } catch (error) {
      verdict = {ok: false, detail: `no answer yet (${error.cause?.code ?? error.name})`, retry: true};
    }
    console.log(`${verdict.ok ? 'ok' : 'wait'}  ${url}: ${verdict.detail}`);
    if (verdict.ok) break;
    if (!verdict.retry) break;
    if (attempt < attempts) await wait(10000);
  }
  if (!verdict.ok) throw Error(`smoke check failed for ${url}: ${verdict.detail}`);
  const metadataUrl = `https://${settings.hostname}/.well-known/cloudflare-access-protected-resource${config.permanent.mcp_server.path}`;
  const response = await fetch(metadataUrl, {redirect: 'manual', signal: AbortSignal.timeout(15000), headers: {Accept: 'application/json'}});
  const discovery = discoveryVerdict({status: response.status, contentType: response.headers.get('content-type'),
    body: (await response.text()).slice(0, 65536)}, {resource: url, authDomain});
  console.log(`${discovery.ok ? 'ok' : 'fail'}  ${metadataUrl}: ${discovery.detail}`);
  if (!discovery.ok) throw Error(`smoke check failed for ${metadataUrl}: ${discovery.detail}`);
  const live = await readLive(api, config, stage);
  const failures = healthFailures(live, {commit, resource: url});
  if (failures.length) throw Error(`smoke check failed for ${settings.worker}: ${failures.join('; ')}`);
  console.log(`ok  ${settings.worker}: version ${live.version.id} of ${commit} at 100%, workers.dev off`);
  output('version_id', live.version.id);
  summary([`- Smoke check: ${url}: ${verdict.detail}`, `- Discovery: ${discovery.detail}`,
    `- Active version: \`${live.version.id}\` (commit \`${commit}\`) at 100%, workers.dev off`, '']);
}

async function readLive(api, config, stage) {
  const worker = `/accounts/${config.account_id}/workers/scripts/${config.stages[stage].worker}`;
  const [deployments, subdomain] = await Promise.all([api.get(`${worker}/deployments`), api.get(`${worker}/subdomain`)]);
  const [deployment] = deployments?.deployments ?? [];
  const id = deployment?.versions?.length === 1 ? deployment.versions[0].version_id : undefined;
  const version = /^[0-9a-f-]{36}$/.test(id ?? '') ? await api.get(`${worker}/versions/${id}`) : undefined;
  return {deployment, version, subdomain};
}

async function history(api, config, stage) {
  const worker = `/accounts/${config.account_id}/workers/scripts/${config.stages[stage].worker}`;
  const deployments = (await api.get(`${worker}/deployments`))?.deployments ?? [];
  const ids = [...new Set(deployments.filter(d => d?.versions?.length === 1).map(d => d.versions[0].version_id))]
    .filter(id => /^[0-9a-f-]{36}$/.test(id ?? ''));
  const versions = new Map(await Promise.all(ids.map(async id => [id, await api.get(`${worker}/versions/${id}`)])));
  console.log(JSON.stringify(deploymentHistory(deployments, versions)));
}

async function activate(api, config, stage, version) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(version ?? '')) throw Error('activate needs a version id');
  const worker = `/accounts/${config.account_id}/workers/scripts/${config.stages[stage].worker}`;
  await api.post(`${worker}/deployments`, {strategy: 'percentage', versions: [{version_id: version, percentage: 100}],
    annotations: {'workers/message': `pmcp ${stage} rollback to ${version}`}});
  console.log(`Deployed version ${version} of ${config.stages[stage].worker} at 100%`);
}

export async function botFight(api, config, on) {
  const path = `/zones/${config.zone.id}/bot_management`;
  const live = await api.get(path);
  if (live.fight_mode === on) console.log(`Bot Fight Mode already ${on ? 'on' : 'off'}`);
  else { await api.put(path, {fight_mode: on}); console.log(`Bot Fight Mode turned ${on ? 'on' : 'off'}`); }
}

async function main([command, stage, dir, commit]) {
  const config = loadConfig();
  if (command === 'bot-fight' && ['off', 'on'].includes(stage)) return botFight(cloudflare(requireToken('CLOUDFLARE_API_TOKEN')), config, stage === 'on');
  if (!config.stages[stage]) throw Error(`unknown stage: ${stage}`);
  const api = cloudflare(requireToken('CLOUDFLARE_API_TOKEN'));
  if (command === 'deploy' && dir) await deploy(api, config, stage, dir, commit);
  else if (command === 'smoke') await smoke(api, config, stage, dir);
  else if (command === 'history') await history(api, config, stage);
  else if (command === 'activate') await activate(api, config, stage, dir);
  else throw Error('usage: deploy.mjs deploy <stage> <bundle-dir> <commit> | smoke <stage> <commit> | history <stage> | activate <stage> <version>');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
}
