// Phase 86 request contract. Transport, operator authorization and timing are injected.
import {classifyAccess, classifyRefresh} from './phase86-provenance.mjs';

export const issuer = 'https://black-surf-581c.cloudflareaccess.com';
export const oauth = issuer + '/cdn-cgi/access/oauth/';
export const resource = 'https://pmcp.gunesis.net/mcp';
const metadata = 'https://pmcp.gunesis.net/.well-known/cloudflare-access-protected-resource/mcp';
export const redirect = 'http://127.0.0.1:53635/pmcp-oauth/callback';
const grants = ['authorization_code', 'refresh_token'];
const responses = ['code'];
const boundedToken = value => typeof value === 'string' && /^[A-Za-z0-9._~+\/:-]{1,8192}={0,2}$/.test(value);
const urlSafe = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(value);
const exactList = (value, expected) => Array.isArray(value) && value.length === expected.length &&
  expected.every(item => value.includes(item));
const markedResponse = (response, status) => response?.status === status && response.redirected === false;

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

  async function probe(access, signal) {
    if (!issued || !Buffer.isBuffer(access) || !boundedToken(access.toString())) throw Error('probe-preflight');
    const response = await send({
      url: resource, method: 'POST', redirect: 'error', credentials: 'omit', signal,
      headers: {'Content-Type':'application/json', Accept:'application/json, text/event-stream',
        Authorization: 'Bearer ' + access.toString()},
      body: JSON.stringify({jsonrpc:'2.0', id:1, method:'initialize', params:{
        protocolVersion:'2025-11-25', capabilities:{}, clientInfo:{name:'pmcp-phase86-acceptance', version:'1.0.0'}
      }})
    });
    return classifyAccess(response, metadata);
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

  return {register, authorizationUrl, exchange, probe, refresh, registration};
}
