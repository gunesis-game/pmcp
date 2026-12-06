import {createHash} from 'node:crypto';
import {loadConfig} from '../cicd/cloudflare-api.mjs';
import {dashboardCallback} from '../cicd/cloudflare-config.mjs';

// The stage e2e-oauth2 signs in to (#24), from cicd/cloudflare.json. The stage
// is named by PMCP_E2E_STAGE (default rc, the only stage tests may use). Only
// public configuration is here; the Access audience and application id are
// assigned by Cloudflare and read at run time.
export const fingerprint = value => createHash('sha256').update(value).digest('hex');

export function oauthStage(name = process.env.PMCP_E2E_STAGE || 'rc', config = loadConfig()) {
  const settings = config.stages[name];
  if (!settings) throw Error(`unknown stage: ${name}`);
  if (name === 'production') throw Error('e2e-oauth2 never signs in to production');
  const testIdentity = config.temporary.test_identity.email;
  if (!config.temporary.test_identity.stages.includes(name)) throw Error(`the test identity is not used on ${name}`);
  const origin = 'https://' + settings.hostname;
  const issuer = 'https://' + config.permanent.organization.auth_domain;
  const dcr = config.permanent.access_application.oauth_configuration.dynamic_client_registration;
  return Object.freeze({
    name, account:config.account_id, zone:config.zone.id, worker:settings.worker, hostname:settings.hostname,
    resource:origin + config.permanent.mcp_server.path,
    metadata:origin + '/.well-known/cloudflare-access-protected-resource' + config.permanent.mcp_server.path,
    issuer, oauth:issuer + '/cdn-cgi/access/oauth/', certs:issuer + '/cdn-cgi/access/certs',
    application:settings.access_application, policy:settings.access_policy, mcpServer:settings.mcp_server.id,
    callbacks:Object.freeze([...dcr.allowed_uris, dashboardCallback(config, name)].sort()),
    members:Object.freeze([...config.permanent.members]),
    testIdentity, testFingerprint:fingerprint(testIdentity),
  });
}

export const stage = oauthStage();
