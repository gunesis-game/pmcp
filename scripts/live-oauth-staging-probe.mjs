import { TokenIntrospection } from '../src/security/TokenIntrospection.ts';
import { randomUUID } from 'node:crypto';
const issuer = 'https://profound-luminance-04-staging.authkit.app';
const endpoint = issuer + '/oauth2/introspection';
const clientId = process.env.PMCP_OAUTH_INTROSPECTION_CLIENT_ID;
const clientSecret = process.env.PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET;
async function main() {
  if (!clientId || !clientSecret) throw new Error('Missing staging credentials');
  const json = async (url, options = {}) => {
    const r = await fetch(url, {...options, redirect:'error', signal:AbortSignal.timeout(5000)});
    if (!r.ok) { await r.body?.cancel(); throw new Error('HTTP ' + r.status); }
    if (!['application/json','application/jwk-set+json'].includes((r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase())) {
      await r.body?.cancel(); throw new Error('Unexpected content type');
    }
    const reader = r.body.getReader();
    let size = 0; const chunks = [];
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 65536) throw new Error('Response exceeds limit');
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally { await reader.cancel(); }
  };
  const m = await json(issuer + '/.well-known/oauth-authorization-server');
  for (const [key,value] of Object.entries({issuer, introspection_endpoint:endpoint,
    jwks_uri:issuer+'/oauth2/jwks', authorization_endpoint:issuer+'/oauth2/authorize',
    token_endpoint:issuer+'/oauth2/token', registration_endpoint:issuer+'/oauth2/register'})) {
    if (m[key] !== value) throw new Error('Unexpected discovery field: '+key);
  }
  if (!m.code_challenge_methods_supported?.includes('S256') || m.client_id_metadata_document_supported !== true)
    throw new Error('Missing MCP discovery capability');
  const keys = await json(m.jwks_uri);
  if (!Array.isArray(keys.keys) || !keys.keys.some(k => ['RSA','EC'].includes(k.kty)))
    throw new Error('No candidate RSA or EC signing key');
  console.log('PASS: discovery and candidate JWKS keys');
  const token = 'pmcp-invalid-' + randomUUID();
  let basic = false, post = false;
  try {
    const verifier = new TokenIntrospection({endpoint,clientId,clientSecret});
    basic = (await verifier.active(token)) === false;
  } catch { /* Report only fixed labels, never provider bodies. */ }
  console.log('Existing PMCP Basic introspection rejects invalid token: '+(basic?'PASS':'FAIL'));
  try {
    const result = await json(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,token,token_type_hint:'access_token'})});
    post = result.active === false;
  } catch { /* No secrets or raw responses in logs. */ }
  console.log('Documented WorkOS body authentication rejects invalid token: '+(post?'PASS':'FAIL'));
  console.log('Positive token validation, credential authentication proof, revocation and user authorization NOT tested.');
  if (!basic || !post) process.exitCode = 1;
}
main().catch(()=>{console.error('Staging probe failed; no provider response logged.');process.exitCode=1;});
