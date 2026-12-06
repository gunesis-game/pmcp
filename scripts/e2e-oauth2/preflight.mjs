import {createHash} from 'node:crypto';
import {applicationView, desiredApplication, differences} from '../cicd/cloudflare-config.mjs';
import {qualifiedCiNote} from '../ci/evidence-note.mjs';
import {policyEmails} from '../phase86-access-api.mjs';

// e2e-oauth2 preflight (#24 step 5), served by the recovery job before sign-in
// and before the code exchange. Replaces the operator-approved Phase 86
// snapshot: the expected state is cicd/cloudflare.json, the test identity and
// the commit under test (tests are the approval). Only fixed check names leave
// this module; addresses and provider bodies stay inside.

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const listLimit = 1000;

// Gmail ignores case, dots and a +suffix in the local part, and googlemail.com
// is the same mailbox, so two spellings of one mailbox compare equal.
export function mailbox(email) {
  const match = /^([^@\s]+)@([^@\s]+)$/.exec(String(email).toLowerCase());
  if (!match) return null;
  const [, local, domain] = match;
  return domain === 'gmail.com' || domain === 'googlemail.com'
    ? local.split('+')[0].replaceAll('.', '') + '@gmail.com' : local + '@' + domain;
}

// Per-identity S1: revoke_user reaches every application the test identity can
// use, so no application but the stage's may admit it. Fails closed: any
// include rule other than a different explicit email counts as admitting it.
export function othersAdmit(apps, appId, identity) {
  if (!Array.isArray(apps) || apps.length >= listLimit) throw Error('apps');
  const ids = apps.map(item => item?.id);
  if (new Set(ids).size !== ids.length || ids.filter(id => id === appId).length !== 1) throw Error('apps');
  const target = mailbox(identity);
  return apps.some(item => {
    if (item.id === appId || item.type === 'bookmark') return false;
    if (!Array.isArray(item.policies)) return true;
    return item.policies.some(policy => {
      if (policy?.decision === 'deny') return false;
      if (!Array.isArray(policy?.include)) return true;
      return policy.include.some(rule => {
        const keys = Object.keys(rule ?? {});
        if (keys.length === 1 && (keys[0] === 'service_token' || keys[0] === 'any_valid_service_token')) return false;
        if (keys.length !== 1 || keys[0] !== 'email' || typeof rule.email?.email !== 'string') return true;
        const other = mailbox(rule.email.email);
        return other === null || other === target;
      });
    });
  });
}

// S6 before/after digest of the application's OAuth configuration and policy.
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const configurationDigest = app => createHash('sha256')
  .update(JSON.stringify(canonical({oauth_configuration:app.oauth_configuration, policies:app.policies}))).digest('hex');

const binding = (version, name) => {
  const matches = version?.resources?.bindings?.filter(item => item?.name === name) ?? [];
  return matches.length === 1 && matches[0].type === 'plain_text' ? matches[0].text : undefined;
};

// Reads everything the preflight compares. api: scripts/cicd/cloudflare-api.mjs.
export async function readStage(api, stage, {ciNote} = {}) {
  const account = `/accounts/${stage.account}`;
  const worker = `${account}/workers/scripts/${stage.worker}`;
  const [apps, providers, deployments, subdomain] = await Promise.all([
    api.list(`${account}/access/apps`), api.list(`${account}/access/identity_providers`),
    api.get(`${worker}/deployments`), api.get(`${worker}/subdomain`),
  ]);
  const named = apps.filter(item => item?.name === stage.application);
  if (named.length !== 1 || !uuid.test(named[0].id ?? '')) throw Error('application');
  const app = await api.get(`${account}/access/apps/${named[0].id}`);
  const [deployment] = deployments?.deployments ?? [];
  const versionId = deployment?.versions?.length === 1 ? deployment.versions[0].version_id : undefined;
  const version = uuid.test(versionId ?? '') ? await api.get(`${worker}/versions/${versionId}`) : undefined;
  return {apps, providers, deployment, version, subdomain, app, ciNote: await ciNote?.()};
}

// The failed checks; empty means the stage is as configured.
export function preflightFailures(observed, {config, stage, commit, repository = 'gunesis-game/pmcp'}) {
  const failures = [];
  const check = (name, test) => { let ok = false; try { ok = test() === true; } catch {} if (!ok) failures.push(name); };
  const {app, apps, providers, deployment, version, subdomain} = observed ?? {};
  const pins = (providers ?? []).filter(p => p?.type === 'onetimepin');
  const pinId = pins.length === 1 ? pins[0].id : undefined;
  check('application', () => typeof pinId === 'string' && app?.policies?.length === 1 &&
    differences(desiredApplication(config, stage.name, [pinId], app.policies[0].id), applicationView(app)).length === 0);
  check('admitted identities', () => {
    const emails = policyEmails(app).map(mailbox).sort();
    const expected = [...stage.members, stage.testIdentity].map(mailbox).sort();
    return emails.length === expected.length && emails.every((email, i) => email === expected[i]);
  });
  check('test identity admitted only by this application', () => othersAdmit(apps, app.id, stage.testIdentity) === false);
  check('one deployment at 100%', () => deployment?.versions?.length === 1 && deployment.versions[0].percentage === 100 &&
    version?.id === deployment.versions[0].version_id);
  check('version is the commit under test', () => version.annotations?.['workers/tag'] === commit);
  check('version bindings', () => binding(version, 'PMCP_RESOURCE_URL') === stage.resource &&
    binding(version, 'PMCP_ACCESS_ISSUER') === stage.issuer && binding(version, 'PMCP_ACCESS_AUDIENCE') === app.aud);
  check('workers.dev and previews off', () => subdomain?.enabled === false && subdomain?.previews_enabled === false);
  check('CI evidence note', () => qualifiedCiNote(observed.ciNote, commit, repository));
  return failures;
}

// The values later steps use: never addresses or secrets.
export function stageFacts(observed) {
  return {appId:observed.app.id, audience:observed.app.aud, digest:configurationDigest(observed.app)};
}
