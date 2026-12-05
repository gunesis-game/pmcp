import {createHash} from 'node:crypto';
import {issuer, resource} from '../tests/fixtures/phase86-client-wire.mjs';

const account = '2c1e8817191be535196115848daf074b';
const appId = '39aed661-78a9-4f2f-a85c-52d46b12dfc3';
const pinId = '1b67510e-b05e-4ed2-9441-f73c2ff63163';
const audience = 'fc9642664e653cb483db0b6c5dcb4343007d1fcec7a359fc9a7d24b7812b91bc';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxBytes = 128 * 1024;

async function cloudflareJson(response) {
  if (!response?.ok || response.redirected !== false ||
      !/^application\/json(?:[ \t]*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      !response.body) {
    void response?.body?.cancel().catch(() => {});
    throw Error('cloudflare-response-rejected');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw Error('cloudflare-response-rejected');
      chunks.push(value);
    }
    const result = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    if (result?.success !== true || !Array.isArray(result.errors) || result.errors.length || !result.result) {
      throw Error('cloudflare-response-rejected');
    }
    return result.result;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// The Allow policy's email includes are PMCP's only membership list: every
// admitted identity reads and writes, and every one must be a Gmail address.
// Only fingerprints leave this module.
function policyMailboxes(app) {
  const [policy] = app.policies ?? [];
  const includes = policy?.include;
  if (app.policies?.length !== 1 || policy.decision !== 'allow' || policy.reusable !== true ||
      policy.precedence !== 1 || !Array.isArray(includes) || includes.length < 1 ||
      policy.require?.length !== 0 || policy.exclude?.length !== 0) {
    throw Error('cloudflare-policy-rejected');
  }
  const emails = includes.map(include => {
    const email = include?.email?.email;
    if (Object.keys(include ?? {}).length !== 1 || typeof email !== 'string' ||
        !/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(email)) throw Error('cloudflare-policy-rejected');
    return email;
  });
  if (new Set(emails).size !== emails.length) throw Error('cloudflare-policy-rejected');
  return emails.map(email => createHash('sha256').update(email).digest('hex')).sort();
}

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
  return {deploymentId:deployment.id,versionId:version.version_id};
}

// The caller supplies a separately authorized read-only token and the approved
// immutable version whose code has already been checked for both activation gates.
export class Phase86CloudflareObservation {
  #approvedVersion;
  #token;
  #request;

  constructor({approvedVersion, readToken} = {}, request = fetch) {
    if (typeof approvedVersion !== 'string' || !uuid.test(approvedVersion) ||
        typeof readToken !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(readToken) ||
        typeof request !== 'function') throw Error('phase86-observation-configuration-rejected');

    this.#approvedVersion = approvedVersion;
    this.#token = readToken;
    this.#request = request;
  }

  async read(signal) {
    if (!(signal instanceof AbortSignal) || signal.aborted) throw Error('phase86-observation-unavailable');
    const finished = new AbortController();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000), finished.signal]);
    const root = 'https://api.cloudflare.com/client/v4/accounts/' + account;
    const get = async path => {
      deadline.throwIfAborted();
      return cloudflareJson(await this.#request(root + path, {
        method:'GET', redirect:'error', credentials:'omit', signal:deadline,
        headers:{Authorization:'Bearer ' + this.#token, Accept:'application/json'},
      }));
    };
    const worker = '/workers/scripts/pmcp';
    try {
      const [app, provider, deployments, alternateRoutes] = await Promise.all([
        get('/access/apps/' + appId), get('/access/identity_providers/' + pinId),
        get(worker + '/deployments'), get(worker + '/subdomain'),
      ]);
      const current = active(deployments);
      const oauth = app.oauth_configuration;
      const registration = oauth?.dynamic_client_registration;
      if (current.versionId !== this.#approvedVersion || app.id !== appId ||
          app.type !== 'mcp' || app.aud !== audience || app.allowed_idps?.length !== 1 ||
          app.allowed_idps[0] !== pinId || provider.id !== pinId || provider.type !== 'onetimepin' ||
          !Array.isArray(registration?.allowed_uris) || registration.allowed_uris.some(x => typeof x !== 'string')) {
        throw Error('cloudflare-state-rejected');
      }

      const mailboxFingerprints = policyMailboxes(app);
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
        mailboxFingerprints, callbacks:registration.allowed_uris,
        workersDev:alternateRoutes.enabled, previewUrls:alternateRoutes.previews_enabled,
      };
    } catch {
      throw Error('phase86-observation-unavailable');
    } finally {
      finished.abort();
    }
  }
}
