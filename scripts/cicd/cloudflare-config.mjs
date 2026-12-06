import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {cloudflare, loadConfig, requireToken} from './cloudflare-api.mjs';

// Brings Cloudflare to the permanent state in cicd/cloudflare.json (#24).
//   plan <stages>     shows each managed setting as ok, create or update
//   apply <stages>    applies the plan, then plans again and fails unless all ok
//   check <stages>    plans and fails unless all ok (promotion: production configured)
//   restore           ends every temporary setting: test identity out of the
//                     Allow policies with its sessions revoked, Bot Fight Mode on
// Each stage has an Allow policy, an MCP server and an Access application.
// <stages> is a comma-separated list of rc and production. The account-wide
// settings (organization, identity providers, Bot Fight Mode) are always managed.
// Settings Cloudflare holds that the file does not name are reported, never deleted.

const sorted = values => [...values].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byJson = values => [...values].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

export function parseStages(config, text) {
  const stages = String(text ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!stages.length || stages.some(s => !config.stages[s]) || new Set(stages).size !== stages.length) {
    throw Error(`stages must be a comma-separated list of: ${Object.keys(config.stages).join(', ')}`);
  }
  return stages;
}

// Fields that differ between the desired object and the live one, by key.
export function differences(desired, live) {
  return Object.keys(desired).filter(key => !same(desired[key], live?.[key]));
}

export function organizationView(live) {
  return live && typeof live === 'object' ? live : null;
}

export function desiredPolicy(config, stage) {
  return {
    name: config.stages[stage].access_policy,
    decision: 'allow',
    include: byJson(config.permanent.members.map(email => ({email: {email}}))),
    exclude: [],
    require: [],
  };
}

export function policyView(live) {
  return {
    name: live.name,
    decision: live.decision,
    include: byJson((live.include ?? []).map(rule => rule.email ? {email: {email: rule.email.email}} : rule)),
    exclude: live.exclude ?? [],
    require: live.require ?? [],
  };
}

export function desiredMcpServer(config, stage) {
  const server = config.permanent.mcp_server;
  const {id, name} = config.stages[stage].mcp_server;
  return {
    id, name,
    description: server.description,
    hostname: `https://${config.stages[stage].hostname}${server.path}`,
    auth_type: server.auth_type,
    secure_web_gateway: server.secure_web_gateway,
    is_shared_oauth_callback_enabled: server.is_shared_oauth_callback_enabled,
  };
}

// The dashboard's OAuth callback for the stage's MCP server, allowed by the application's DCR.
export function dashboardCallback(config, stage) {
  return config.permanent.mcp_server.dashboard_callback
    .replace('{account_id}', config.account_id)
    .replace('{mcp_server_id}', config.stages[stage].mcp_server.id);
}

export function desiredApplication(config, stage, idpIds, policyId) {
  const app = config.permanent.access_application;
  const dcr = app.oauth_configuration.dynamic_client_registration;
  return {
    name: config.stages[stage].access_application,
    type: app.type,
    destinations: byJson([
      {type: 'via_mcp_server_portal', mcp_server_id: config.stages[stage].mcp_server.id},
      {type: 'public', uri: config.stages[stage].hostname},
    ]),
    allowed_idps: sorted(idpIds),
    session_duration: app.session_duration,
    auto_redirect_to_identity: app.auto_redirect_to_identity,
    http_only_cookie_attribute: app.http_only_cookie_attribute,
    options_preflight_bypass: app.options_preflight_bypass,
    cors_headers: app.cors_headers,
    oauth_configuration: {
      enabled: app.oauth_configuration.enabled,
      dynamic_client_registration: {...dcr, allowed_uris: sorted([...dcr.allowed_uris, dashboardCallback(config, stage)])},
    },
    policies: [{id: policyId, precedence: 1}],
  };
}

export function applicationView(live) {
  const oauth = live.oauth_configuration ?? {};
  const dcr = oauth.dynamic_client_registration ?? {};
  return {
    name: live.name,
    type: live.type,
    destinations: byJson((live.destinations ?? []).map(d => d.type === 'via_mcp_server_portal'
      ? {type: d.type, mcp_server_id: d.mcp_server_id} : d.type === 'public' ? {type: d.type, uri: d.uri} : d)),
    allowed_idps: sorted(live.allowed_idps ?? []),
    session_duration: live.session_duration,
    auto_redirect_to_identity: live.auto_redirect_to_identity,
    http_only_cookie_attribute: live.http_only_cookie_attribute,
    options_preflight_bypass: live.options_preflight_bypass,
    cors_headers: live.cors_headers && {
      allow_all_headers: live.cors_headers.allow_all_headers,
      allow_all_methods: live.cors_headers.allow_all_methods,
      allow_all_origins: live.cors_headers.allow_all_origins,
    },
    oauth_configuration: {
      enabled: oauth.enabled,
      dynamic_client_registration: {
        enabled: dcr.enabled,
        allowed_uris: sorted(dcr.allowed_uris ?? []),
        allow_any_on_localhost: dcr.allow_any_on_localhost,
        allow_any_on_loopback: dcr.allow_any_on_loopback,
      },
    },
    policies: (live.policies ?? []).map(p => ({id: p.id, precedence: p.precedence})),
  };
}

export function identityProviderView(desired, live) {
  const config = Object.fromEntries(Object.keys(desired.config).map(key => [key, live.config?.[key]]));
  return {type: live.type, name: live.name, config};
}

export class Run {
  constructor(api, config, apply) {
    this.api = api; this.config = config; this.apply = apply;
    this.account = `/accounts/${config.account_id}`;
    this.rows = []; this.pending = 0;
  }

  note(resource, state, detail = '') {
    this.rows.push({resource, state, detail});
    if (state === 'create' || state === 'update' || state === 'error') this.pending++;
    console.log(`${state.padEnd(9)} ${resource}${detail ? ` — ${detail}` : ''}`);
  }

  async organization() {
    const desired = this.config.permanent.organization;
    let live = null;
    try { live = organizationView(await this.api.get(`${this.account}/access/organizations`)); }
    catch (error) { if (error.status !== 404) throw error; }
    if (!live || !live.auth_domain) {
      this.note('Access organization', 'create', desired.auth_domain);
      if (this.apply) await this.api.post(`${this.account}/access/organizations`, desired);
      return;
    }
    if (live.auth_domain !== desired.auth_domain) {
      // The auth domain is the Worker's issuer: never changed automatically.
      this.note('Access organization', 'error', `auth domain is ${live.auth_domain}; the file says ${desired.auth_domain}`);
      return;
    }
    const diff = differences(desired, live);
    this.note('Access organization', diff.length ? 'update' : 'ok', diff.join(', '));
    if (diff.length && this.apply) await this.api.put(`${this.account}/access/organizations`, desired);
  }

  async identityProviders() {
    const live = await this.api.list(`${this.account}/access/identity_providers`);
    const ids = {};
    for (const desired of this.config.permanent.identity_providers) {
      const found = live.find(idp => idp.type === desired.type);
      const label = `Identity provider ${desired.type}`;
      if (!found) {
        this.note(label, 'create', desired.name);
        if (this.apply) ids[desired.type] = (await this.api.post(`${this.account}/access/identity_providers`, desired)).id;
        continue;
      }
      ids[desired.type] = found.id;
      const diff = differences(desired, identityProviderView(desired, found));
      this.note(label, diff.length ? 'update' : 'ok', diff.join(', '));
      if (diff.length && this.apply) await this.api.put(`${this.account}/access/identity_providers/${found.id}`, desired);
    }
    for (const extra of live.filter(idp => !this.config.permanent.identity_providers.some(d => d.type === idp.type))) {
      this.note(`Identity provider ${extra.type}`, 'unmanaged', extra.name);
    }
    return ids;
  }

  async botManagement() {
    const path = `/zones/${this.config.zone.id}/bot_management`;
    const desired = this.config.permanent.bot_management;
    const live = await this.api.get(path);
    const diff = differences(desired, live);
    this.note('Bot Fight Mode', diff.length ? 'update' : 'ok', diff.length ? `fight_mode ${live.fight_mode} → ${desired.fight_mode}` : '');
    if (diff.length && this.apply) await this.api.put(path, desired);
  }

  // The stage's MCP server (Access AI controls). The application points at it, so it comes first.
  // Its hostname cannot be updated in place: a different one is an error, never replaced automatically.
  async mcpServer(stage, servers) {
    const desired = desiredMcpServer(this.config, stage);
    const label = `${stage}: MCP server "${desired.id}"`;
    const live = servers.find(s => s.id === desired.id);
    if (!live) {
      this.note(label, 'create', desired.hostname);
      if (this.apply) await this.api.post(`${this.account}/access/ai-controls/mcp/servers`, desired);
      return;
    }
    if (live.hostname !== desired.hostname || live.auth_type !== desired.auth_type) {
      this.note(label, 'error', `hostname or auth type is ${live.hostname} ${live.auth_type}; the file says ${desired.hostname} ${desired.auth_type}`);
      return;
    }
    const {id, hostname, auth_type, ...updatable} = desired;
    const diff = differences(updatable, live);
    this.note(label, diff.length ? 'update' : 'ok', diff.join(', '));
    if (diff.length && this.apply) await this.api.put(`${this.account}/access/ai-controls/mcp/servers/${id}`, updatable);
  }

  async stage(stage, idpIds, policies, apps, servers) {
    await this.mcpServer(stage, servers);
    const policyDesired = desiredPolicy(this.config, stage);
    let policy = policies.find(p => p.name === policyDesired.name);
    if (!policy) {
      this.note(`${stage}: Allow policy "${policyDesired.name}"`, 'create');
      if (this.apply) policy = await this.api.post(`${this.account}/access/policies`, policyDesired);
    } else {
      const diff = differences(policyDesired, policyView(policy));
      this.note(`${stage}: Allow policy "${policyDesired.name}"`, diff.length ? 'update' : 'ok', diff.join(', '));
      if (diff.length && this.apply) await this.api.put(`${this.account}/access/policies/${policy.id}`, policyDesired);
    }
    const types = this.config.permanent.access_application.allowed_idp_types;
    const idps = types.map(type => idpIds[type]).filter(Boolean);
    const appName = this.config.stages[stage].access_application;
    const app = apps.find(a => a.name === appName);
    if (!policy || idps.length !== types.length) {
      // Only reached in a plan: the policy or an identity provider is still to be created.
      this.note(`${stage}: Access application "${appName}"`, app ? 'update' : 'create', 'after the policy and identity providers');
      return;
    }
    const desired = desiredApplication(this.config, stage, idps, policy.id);
    if (!app) {
      this.note(`${stage}: Access application "${appName}"`, 'create', this.config.stages[stage].hostname);
      if (this.apply) await this.api.post(`${this.account}/access/apps`, desired);
      return;
    }
    const diff = differences(desired, applicationView(app));
    this.note(`${stage}: Access application "${appName}"`, diff.length ? 'update' : 'ok', diff.join(', '));
    if (diff.length && this.apply) await this.api.put(`${this.account}/access/apps/${app.id}`, desired);
  }

  async all(stages) {
    await this.organization();
    const idpIds = await this.identityProviders();
    await this.botManagement();
    const policies = await this.api.list(`${this.account}/access/policies`);
    const apps = await this.api.list(`${this.account}/access/apps`);
    const servers = await this.api.list(`${this.account}/access/ai-controls/mcp/servers`);
    for (const stage of stages) await this.stage(stage, idpIds, policies, apps, servers);
    const managed = Object.values(this.config.stages);
    for (const s of servers.filter(s => !managed.some(m => m.mcp_server.id === s.id))) this.note(`MCP server "${s.id}"`, 'unmanaged');
    for (const p of policies.filter(p => !managed.some(s => s.access_policy === p.name))) this.note(`Allow policy "${p.name}"`, 'unmanaged');
    for (const a of apps.filter(a => !managed.some(s => s.access_application === a.name))) this.note(`Access application "${a.name}"`, 'unmanaged');
  }

  // Ends every temporary setting, whatever state a run left behind.
  async restore() {
    const {email} = this.config.temporary.test_identity;
    const policies = await this.api.list(`${this.account}/access/policies`);
    for (const stage of Object.keys(this.config.stages)) {
      const policy = policies.find(p => p.name === this.config.stages[stage].access_policy);
      if (!policy) continue;
      const include = (policy.include ?? []).filter(rule => rule.email?.email !== email);
      if (include.length === (policy.include ?? []).length) { this.note(`${stage}: test identity`, 'ok', 'not in the policy'); continue; }
      await this.api.put(`${this.account}/access/policies/${policy.id}`,
        {name: policy.name, decision: policy.decision, include, exclude: policy.exclude ?? [], require: policy.require ?? []});
      this.note(`${stage}: test identity`, 'restored', 'removed from the policy');
    }
    try {
      await this.api.post(`${this.account}/access/organizations/revoke_user`, {email});
      this.note('Test identity sessions', 'restored', 'revoked');
    } catch (error) {
      // Cloudflare refuses to revoke an identity that never signed in.
      this.note('Test identity sessions', 'ok', `nothing revoked (${error.message})`);
    }
    const path = `/zones/${this.config.zone.id}/bot_management`;
    const live = await this.api.get(path);
    if (live.fight_mode === true) this.note('Bot Fight Mode', 'ok', 'on');
    else { await this.api.put(path, {fight_mode: true}); this.note('Bot Fight Mode', 'restored', 'turned on'); }
  }

  summary(title) {
    const file = process.env.GITHUB_STEP_SUMMARY;
    if (!file) return;
    const lines = [`### ${title}`, '', '| Setting | State | Detail |', '| --- | --- | --- |',
      ...this.rows.map(r => `| ${r.resource} | ${r.state} | ${r.detail.replace(/\|/g, '\\|')} |`), ''];
    appendFileSync(file, lines.join('\n') + '\n');
  }
}

async function main([command, stagesText]) {
  const config = loadConfig();
  const api = cloudflare(requireToken('CLOUDFLARE_API_TOKEN'));
  if (command === 'restore') {
    const run = new Run(api, config, true);
    await run.restore();
    run.summary('Temporary Cloudflare settings restored');
    return;
  }
  if (!['plan', 'apply', 'check'].includes(command)) throw Error('usage: cloudflare-config.mjs plan|apply|check <stages> | restore');
  const stages = parseStages(config, stagesText);
  const run = new Run(api, config, command === 'apply');
  await run.all(stages);
  run.summary(`Cloudflare ${command} (${stages.join(', ')})`);
  if (command === 'apply') {
    console.log('--- verify');
    const check = new Run(api, config, false);
    await check.all(stages);
    check.summary('Cloudflare state after apply');
    if (check.pending) throw Error(`${check.pending} setting(s) still differ from cicd/cloudflare.json after apply`);
  } else if (command === 'check' && run.pending) {
    throw Error(`${run.pending} setting(s) differ from cicd/cloudflare.json: run Configure Cloudflare first`);
  } else if (run.rows.some(r => r.state === 'error')) {
    throw Error('the plan has errors');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
}
