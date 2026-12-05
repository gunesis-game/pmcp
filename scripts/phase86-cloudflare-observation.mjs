import {createHash} from 'node:crypto';
import {issuer, resource} from '../tests/fixtures/phase86-client-wire.mjs';
import {apiRoot, appId, cloudflareResult, mailboxFingerprint, policyEmails, workflowMailboxFingerprint} from './phase86-access-api.mjs';

const pinId = '1b67510e-b05e-4ed2-9441-f73c2ff63163';
const audience = 'fc9642664e653cb483db0b6c5dcb4343007d1fcec7a359fc9a7d24b7812b91bc';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxBytes = 128 * 1024;
const listBytes = 1024 * 1024;
const listLimit = 1000;

// Gmail ignores case, dots and a +suffix in the local part, and googlemail.com
// is the same mailbox, so two spellings of one mailbox compare equal.
function mailbox(email) {
  const match = /^([^@s]+)@([^@s]+)$/.exec(String(email).toLowerCase());
  if (!match) return null;
  const [, local, domain] = match;
  return domain === 'gmail.com' || domain === 'googlemail.com'
    ? local.split('+')[0].replaceAll('.', '') + '@gmail.com' : local + '@' + domain;
}

// Per-identity S1 (record: phase-86-per-identity-revocation-2026-12-05.md):
// revoke_user reaches every application the workflow identity can use, so no
// application but PMCP may admit it. Fails closed: any include rule other than
// a different explicit email (groups, domains, lists, everyone, login methods)
// counts as admitting it. Deny policies admit no one; exclude and require rules
// only narrow and are ignored, which can only overstate admission.
function othersAdmit(apps, workflow) {
  if (!Array.isArray(apps) || apps.length >= listLimit) throw Error('cloudflare-apps-rejected');
  const ids = apps.map(item => item?.id);
  if (new Set(ids).size !== ids.length || ids.filter(id => id === appId).length !== 1) {
    throw Error('cloudflare-apps-rejected');
  }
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
        return other === null || other === workflow;
      });
    });
  });
}

// S6 before/after digest of PMCP's OAuth configuration and Access policy.
// Keys are sorted so the digest changes only when a value does.
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const configurationDigest = app => createHash('sha256')
  .update(JSON.stringify(canonical({oauth_configuration:app.oauth_configuration, policies:app.policies}))).digest('hex');

function binding(version, name) {
  const matches = version.resources?.bindings?.filter(item => item.name === name);
  if (matches?.length !== 1 || matches[0].type !== 'plain_text' || typeof matches[0].text !== 'string') {
    throw Error('cloudflare-binding-rejected');
  }
  return matches[0].text;
}

function active(deployments) {
  const [deployment] = deployments.deployments ?? [];
  const [version] = deployment?.versions ?? [];
  if (!uuid.test(deployment?.id ?? '') || deployment.versions?.length !== 1 ||
      !uuid.test(version?.version_id ?? '') || version.percentage !== 100) {
    throw Error('cloudflare-deployment-rejected');
  }
  // Shown to the operator in the snapshot summary, so only a plain timestamp passes.
  const deployedOn = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(deployment.created_on ?? '')
    ? deployment.created_on : null;
  return {deploymentId:deployment.id,versionId:version.version_id,deployedOn};
}

// The caller supplies a separately authorized read-only token and the approved
// immutable version whose code has already been checked for both activation gates.
// A snapshot reader (snapshot: true, no approved version) is the preflight job's:
// it reports whichever version is active, for the operator to approve
// (record: phase-86-per-identity-revocation-2026-12-05.md, per-run snapshot).
export class Phase86CloudflareObservation {
  #approvedVersion;
  #token;
  #request;
  #workflow;
  #snapshot;

  constructor({approvedVersion, readToken, workflowFingerprint = workflowMailboxFingerprint, snapshot = false} = {},
    request = fetch) {
    if (typeof snapshot !== 'boolean' ||
        (snapshot ? approvedVersion !== undefined : typeof approvedVersion !== 'string' || !uuid.test(approvedVersion)) ||
        typeof readToken !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(readToken) ||
        typeof workflowFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(workflowFingerprint) ||
        typeof request !== 'function') throw Error('phase86-observation-configuration-rejected');

    this.#approvedVersion = approvedVersion;
    this.#token = readToken;
    this.#request = request;
    this.#workflow = workflowFingerprint;
    this.#snapshot = snapshot;
  }

  async read(signal) {
    if (!(signal instanceof AbortSignal) || signal.aborted) throw Error('phase86-observation-unavailable');
    const finished = new AbortController();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000), finished.signal]);
    const get = async (path, bound = maxBytes) => {
      deadline.throwIfAborted();
      return cloudflareResult(await this.#request(apiRoot + path, {
        method:'GET', redirect:'error', credentials:'omit', signal:deadline,
        headers:{Authorization:'Bearer ' + this.#token, Accept:'application/json'},
      }), bound);
    };
    const worker = '/workers/scripts/pmcp';
    try {
      const [app, provider, deployments, alternateRoutes, apps] = await Promise.all([
        get('/access/apps/' + appId), get('/access/identity_providers/' + pinId),
        get(worker + '/deployments'), get(worker + '/subdomain'),
        get('/access/apps?per_page=' + listLimit, listBytes),
      ]);
      const current = active(deployments);
      const oauth = app.oauth_configuration;
      const registration = oauth?.dynamic_client_registration;
      if ((!this.#snapshot && current.versionId !== this.#approvedVersion) || app.id !== appId ||
          app.type !== 'mcp' || app.aud !== audience || app.allowed_idps?.length !== 1 ||
          app.allowed_idps[0] !== pinId || provider.id !== pinId || provider.type !== 'onetimepin' ||
          !Array.isArray(registration?.allowed_uris) || registration.allowed_uris.some(x => typeof x !== 'string')) {
        throw Error('cloudflare-state-rejected');
      }

      const emails = policyEmails(app);
      const mailboxFingerprints = emails.map(mailboxFingerprint).sort();
      const workflow = emails.filter(email => mailboxFingerprint(email) === this.#workflow);
      // Exclusive only when PMCP admits the workflow identity and nothing else does.
      const workflowExclusive = workflow.length === 1 && !othersAdmit(apps, mailbox(workflow[0]));
      const version = await get(worker + '/versions/' + current.versionId);
      if (version.id !== current.versionId || binding(version,'PMCP_ACCESS_ISSUER') !== issuer ||
          binding(version,'PMCP_ACCESS_AUDIENCE') !== audience || binding(version,'PMCP_RESOURCE_URL') !== resource) {
        throw Error('cloudflare-version-rejected');
      }
      const freeTierVerified = binding(version,'PMCP_FREE_TIER_VERIFIED');
      const confirmed = active(await get(worker + '/deployments'));
      if (confirmed.deploymentId !== current.deploymentId || confirmed.versionId !== current.versionId) {
        throw Error('cloudflare-deployment-drift');
      }
      deadline.throwIfAborted();

      return {
        activeVersion:current.versionId, activeTraffic:100, freeTierVerified,
        securityGateClosed:freeTierVerified === 'false', activationGateClosed:freeTierVerified === 'false',
        managedOAuth:oauth.enabled, dynamicRegistration:registration.enabled,
        allowAnyLocalhost:registration.allow_any_on_localhost, allowAnyLoopback:registration.allow_any_on_loopback,
        accountMembersOnly:false, identityProvider:provider.type,
        mailboxFingerprints, workflowExclusive, callbacks:registration.allowed_uris,
        configurationDigest:configurationDigest(app),
        workersDev:alternateRoutes.enabled, previewUrls:alternateRoutes.previews_enabled,
        ...(this.#snapshot ? {deployedOn:current.deployedOn} : {}),
      };
    } catch {
      throw Error('phase86-observation-unavailable');
    } finally {
      finished.abort();
    }
  }
}
