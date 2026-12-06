// e2e-oauth2 request contract (formerly Phase 86). Transport and timing are
// injected; the endpoints are the stage's (scripts/e2e-oauth2/stage.mjs).
import {classifyAccess, classifyCalls, classifyRefresh} from './phase86-provenance.mjs';
import {stage} from '../../scripts/e2e-oauth2/stage.mjs';

export const issuer = stage.issuer;
export const oauth = stage.oauth;
export const resource = stage.resource;
const metadata = stage.metadata;
export const redirect = 'http://127.0.0.1:53635/pmcp-oauth/callback';
const grants = ['authorization_code', 'refresh_token'];
const responses = ['code'];
const boundedToken = value => typeof value === 'string' && /^[A-Za-z0-9._~+\/:-]{1,8192}={0,2}$/.test(value);
const urlSafe = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(value);
const exactList = (value, expected) => Array.isArray(value) && value.length === expected.length &&
  expected.every(item => value.includes(item));
const markedResponse = (response, status) => response?.status === status && response.redirected === false;

// The MCP request headers, as the repository's request helper sends them.
export const mcpRequestHeaders = Object.freeze({'Content-Type':'application/json',
  Accept:'application/json, text/event-stream', 'MCP-Protocol-Version':'2025-11-25'});

export function phase86Client(send) {
  let clientId, authorizationBuilt = false, registered = false, exchanged = false, issued = false, refreshed = false;

  function post(url, type, body, signal, authorization) {
    return send({
      url, method: 'POST', redirect: 'error', credentials: 'omit', signal,
      headers: {'Content-Type': type, ...(authorization ? {Authorization: authorization} : {})},
      body
    });
  }

  async function register(signal) {
    if (registered) throw Error('registration-budget');
    registered = true;
    const response = await post(oauth + 'registration', 'application/json', JSON.stringify({
      redirect_uris: [redirect], token_endpoint_auth_method: 'none',
      grant_types: grants, response_types: responses
    }), signal);
    const body = response?.body;
    if (!markedResponse(response, 201) || !boundedToken(body?.client_id) ||
        !exactList(body.redirect_uris, [redirect]) || body.token_endpoint_auth_method !== 'none' ||
        !exactList(body.grant_types, grants) || !exactList(body.response_types, responses) ||
        Object.hasOwn(body, 'client_secret') || Object.hasOwn(body, 'registration_access_token')) {
      throw Error('registration-uncertain');
    }
    clientId = body.client_id;
    return clientId;
  }

  function authorizationUrl(state, challenge) {
    if (!clientId || authorizationBuilt || !urlSafe(state) || !urlSafe(challenge)) {
      throw Error('authorization-preflight');
    }
    authorizationBuilt = true;
    return oauth + 'authorization?' + new URLSearchParams({
      client_id: clientId, redirect_uri: redirect, resource, response_type: 'code',
      response_mode: 'query', state, code_challenge: challenge, code_challenge_method: 'S256'
    });
  }

  async function exchange(code, verifier, signal) {
    if (!authorizationBuilt || exchanged || !boundedToken(code) || !urlSafe(verifier)) throw Error('exchange-budget');
    exchanged = true;
    const response = await post(oauth + 'token', 'application/x-www-form-urlencoded', new URLSearchParams({
      client_id: clientId, resource, grant_type: 'authorization_code',
      redirect_uri: redirect, code, code_verifier: verifier
    }).toString(), signal);
    const body = response?.body;
    if (!markedResponse(response, 200) || !boundedToken(body?.access_token) ||
        !boundedToken(body.refresh_token) || !Number.isSafeInteger(body.expires_in) || body.expires_in <= 0 ||
        typeof body.token_type !== 'string' || body.token_type.toLowerCase() !== 'bearer') {
      throw Error('ambiguous-issuance');
    }
    issued = true;
    return {access: Buffer.from(body.access_token), refresh: Buffer.from(body.refresh_token), expiresIn: body.expires_in};
  }

  const rpc = (access, method, params, signal) => send({
    url: resource, method: 'POST', redirect: 'error', credentials: 'omit', signal,
    headers: {...mcpRequestHeaders, Authorization: 'Bearer ' + access.toString()},
    body: JSON.stringify({jsonrpc:'2.0', id:1, method, params})
  });

  async function probe(access, signal) {
    if (!issued || !Buffer.isBuffer(access) || !boundedToken(access.toString())) throw Error('probe-preflight');
    const response = await rpc(access, 'initialize', {protocolVersion:'2025-11-25', capabilities:{},
      clientInfo:{name:'pmcp-e2e-oauth2', version:'1.0.0'}}, signal);
    return classifyAccess(response, metadata);
  }

  // Real MCP calls after the baseline: list the tools, then call one that reads only.
  async function calls(access, signal) {
    if (!issued || !Buffer.isBuffer(access) || !boundedToken(access.toString())) throw Error('calls-preflight');
    const list = await rpc(access, 'tools/list', {}, signal);
    const call = await rpc(access, 'tools/call', {name:'search_guide', arguments:{}}, signal);
    return classifyCalls(list, call);
  }

  async function refresh(original, signal) {
    if (!issued || refreshed || !Buffer.isBuffer(original) || !boundedToken(original.toString())) {
      throw Error('refresh-budget');
    }
    refreshed = true;
    const response = await post(oauth + 'token', 'application/x-www-form-urlencoded', new URLSearchParams({
      client_id: clientId, resource, grant_type: 'refresh_token', refresh_token: original.toString()
    }).toString(), signal);
    return classifyRefresh(response);
  }

  // For the S6 record: registration accepted only this exact public client.
  const registration = () => clientId ? {clientId, authMethod:'none', grantTypes:[...grants]} : null;

  return {register, authorizationUrl, exchange, probe, calls, refresh, registration};
}
