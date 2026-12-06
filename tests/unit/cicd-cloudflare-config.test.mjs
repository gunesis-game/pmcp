import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {Run, applicationView, desiredApplication, parseStages} from '../../scripts/cicd/cloudflare-config.mjs';

const config = loadConfig();
const account = `/accounts/${config.account_id}`;
const botPath = `/zones/${config.zone.id}/bot_management`;

// An in-memory Cloudflare account that stores what is written, as the API does.
function fakeAccount({organization = null, idps = [], policies = [], apps = [], fightMode = true} = {}) {
  const state = {organization, idps: [...idps], policies: [...policies], apps: [...apps], bot: {fight_mode: fightMode, enable_js: true}, revoked: []};
  let next = 1;
  const id = () => `id-${next++}`;
  const notFound = () => Object.assign(Error('not found'), {status: 404});
  const api = {
    async get(path) {
      if (path === `${account}/access/organizations`) { if (!state.organization) throw notFound(); return state.organization; }
      if (path === botPath) return {...state.bot};
      throw Error('unexpected GET ' + path);
    },
    async list(path) {
      if (path === `${account}/access/identity_providers`) return state.idps;
      if (path === `${account}/access/policies`) return state.policies;
      if (path === `${account}/access/apps`) return state.apps;
      throw Error('unexpected list ' + path);
    },
    async post(path, body) {
      if (path === `${account}/access/organizations`) { state.organization = {...body}; return state.organization; }
      if (path === `${account}/access/organizations/revoke_user`) { state.revoked.push(body.email); return true; }
      const item = {...structuredClone(body), id: id()};
      if (path === `${account}/access/identity_providers`) state.idps.push(item);
      else if (path === `${account}/access/policies`) state.policies.push(item);
      else if (path === `${account}/access/apps`) state.apps.push(item);
      else throw Error('unexpected POST ' + path);
      return item;
    },
    async put(path, body) {
      if (path === `${account}/access/organizations`) { state.organization = {...state.organization, ...body}; return state.organization; }
      if (path === botPath) { Object.assign(state.bot, body); return state.bot; }
      for (const key of ['identity_providers', 'policies', 'apps']) {
        const prefix = `${account}/access/${key}/`;
        if (path.startsWith(prefix)) {
          const list = state[key === 'identity_providers' ? 'idps' : key];
          const index = list.findIndex(item => item.id === path.slice(prefix.length));
          list[index] = {...structuredClone(body), id: list[index].id};
          return list[index];
        }
      }
      throw Error('unexpected PUT ' + path);
    },
  };
  return {api, state};
}

const quiet = fn => async () => { const log = console.log; console.log = () => {}; try { await fn(); } finally { console.log = log; } };

test('stages are checked against the config file', () => {
  assert.deepEqual(parseStages(config, 'rc'), ['rc']);
  assert.deepEqual(parseStages(config, 'rc,production'), ['rc', 'production']);
  assert.throws(() => parseStages(config, 'staging'));
  assert.throws(() => parseStages(config, 'rc,rc'));
  assert.throws(() => parseStages(config, ''));
});

test('the desired application matches its own live view', () => {
  const desired = desiredApplication(config, 'rc', ['otp'], 'policy-1');
  assert.deepEqual(applicationView({...desired, id: 'x', aud: 'y', self_hosted_domains: ['pmcp-rc.gunesis.net']}), desired);
  assert.deepEqual(desired.destinations, [{type: 'public', uri: 'pmcp-rc.gunesis.net'}]);
  assert.ok(!desired.oauth_configuration.dynamic_client_registration.allowed_uris.some(u => u.includes('dash.cloudflare.com')));
});

test('an empty account is planned as creates and applied to the file', quiet(async () => {
  const {api, state} = fakeAccount({fightMode: false});
  const plan = new Run(api, config, false);
  await plan.all(['rc']);
  assert.equal(plan.rows.filter(r => r.state === 'create').length, 5);
  assert.equal(state.idps.length, 0, 'a plan writes nothing');

  await new Run(api, config, true).all(['rc']);
  const check = new Run(api, config, false);
  await check.all(['rc']);
  assert.equal(check.pending, 0, JSON.stringify(check.rows));
  assert.equal(state.organization.auth_domain, 'black-surf-581c.cloudflareaccess.com');
  assert.deepEqual(state.idps.map(i => i.type).sort(), ['cloudflare', 'onetimepin']);
  assert.equal(state.bot.fight_mode, true);
  assert.deepEqual(state.policies[0].include, [{email: {email: 'gunesis.game@gmail.com'}}]);
  const app = state.apps[0];
  assert.equal(app.name, 'PMCP RC');
  assert.deepEqual(app.allowed_idps, [state.idps.find(i => i.type === 'onetimepin').id]);
  assert.deepEqual(app.policies, [{id: state.policies[0].id, precedence: 1}]);
}));

test('a changed auth domain is an error, never changed automatically', quiet(async () => {
  const {api, state} = fakeAccount({organization: {...config.permanent.organization, auth_domain: 'other.cloudflareaccess.com'}});
  const run = new Run(api, config, true);
  await run.all(['rc']);
  assert.ok(run.rows.some(r => r.resource === 'Access organization' && r.state === 'error'));
  assert.equal(state.organization.auth_domain, 'other.cloudflareaccess.com');
}));

test('settings the file does not name are reported, not deleted', quiet(async () => {
  const {api, state} = fakeAccount({policies: [{id: 'p', name: 'Someone else', decision: 'allow', include: []}], apps: [{id: 'a', name: 'Other app'}]});
  const run = new Run(api, config, true);
  await run.all(['rc']);
  assert.ok(run.rows.some(r => r.state === 'unmanaged' && r.resource.includes('Someone else')));
  assert.ok(run.rows.some(r => r.state === 'unmanaged' && r.resource.includes('Other app')));
  assert.ok(state.policies.some(p => p.id === 'p') && state.apps.some(a => a.id === 'a'));
}));

test('restore ends the temporary settings', quiet(async () => {
  const email = config.temporary.test_identity.email;
  const {api, state} = fakeAccount({fightMode: false, policies: [{id: 'p', name: 'PMCP RC Access', decision: 'allow',
    include: [{email: {email: 'gunesis.game@gmail.com'}}, {email: {email}}], exclude: [], require: []}]});
  const run = new Run(api, config, true);
  await run.restore();
  assert.deepEqual(state.policies[0].include, [{email: {email: 'gunesis.game@gmail.com'}}]);
  assert.deepEqual(state.revoked, [email]);
  assert.equal(state.bot.fight_mode, true);
}));
