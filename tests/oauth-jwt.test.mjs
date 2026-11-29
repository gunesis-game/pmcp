import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { OAuthTokenVerifier } from "../src/security/OAuthTokenVerifier.ts";
import { OAuthGate } from "../src/security/OAuthGate.ts";

const issuer = "https://issuer.example";
const resource = "https://pmcp.example/mcp";

test("real signed JWTs enforce audience, issuer, type, expiry, lifetime and signature", async t => {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const foreign = await generateKeyPair("ES256");
  const jwk = { ...await exportJWK(publicKey), kid: "key", alg: "ES256", use: "sig" };
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(String(url), issuer + "/keys");
    fetches++;
    return Response.json({ keys: [jwk] });
  });
  const verifier = new OAuthTokenVerifier({ introspection: { active: async () => true }, issuer, resource, jwksUri: issuer + "/keys" });
  const now = Math.floor(Date.now()/1000);
  const sign = (claims = {}, header = {}, key = privateKey) =>
    new SignJWT({ iss: issuer, aud: resource, sub: "alice", client_id: "agent-a", jti: "id1",
      scope: "pmcp:read", iat: now, exp: now+300, ...claims })
      .setProtectedHeader({ alg: "ES256", kid: "key", typ: "at+jwt", ...header }).sign(key);
  const first = await verifier.verifyAccessToken(await sign());
  assert.deepEqual(first.scopes, ["pmcp:read"]);
  assert.equal(first.resource.href, resource);
  const refreshed = await verifier.verifyAccessToken(await sign({ jti: "id2", client_id: "agent-b" }));
  assert.equal(first.extra.principal, refreshed.extra.principal);
  const other = await verifier.verifyAccessToken(await sign({ sub: "bob" }));
  assert.notEqual(first.extra.principal, other.extra.principal);
  for (const token of [
    await sign({ aud: "https://other.example" }),
    await sign({ iss: "https://other.example" }),
    await sign({ exp: now-1 }),
    await sign({ nbf: now+60 }),
    await sign({ exp: now+901 }),
    await sign({ iat: now+60 }),
    await sign({ scope: "pmcp:read\tpmcp:write" }),
    await sign({}, { typ: "JWT" }),
    await sign({}, {}, foreign.privateKey)
  ]) await assert.rejects(verifier.verifyAccessToken(token), /Invalid access token/);
  assert.equal(fetches, 1);
});

test("OAuth gate rejects ambiguous bearer headers and never caches challenges", async () => {
  let checks = 0;
  const gate = new OAuthGate({ resourceServerUrl: new URL(resource), oauthMetadata: { issuer } }, {
    async verifyAccessToken() { checks++; throw new Error("must not reach verifier"); }
  });
  for (const authorization of ["Bearer one, Bearer two", "Bearer one two", "Basic abc"]) {
    const response = await gate.authenticate(new Request(resource, { headers: { Authorization: authorization } }));
    assert.equal(response.status, 401);
    assert.match(response.headers.get("WWW-Authenticate"), /resource_metadata=/);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  assert.equal(checks, 0);
});

test("OAuth credential identity is a stable fingerprint of the verified token, not the shared client ID", async () => {
  const gate = new OAuthGate({ resourceServerUrl: new URL(resource), oauthMetadata: { issuer } }, {
    async verifyAccessToken(token) {
      return { token, clientId:"shared-client", scopes:["pmcp:write"], expiresAt:Date.now()/1000+60,
        resource:new URL(resource), extra:{principal:"alice"} };
    }
  });
  const auth = token => gate.authenticate(new Request(resource,{headers:{Authorization:"Bearer "+token}}));
  const first = await auth("token-one");
  const repeat = await auth("token-one");
  const second = await auth("token-two");
  assert.match(first.credentialId,/^[a-f0-9]{64}$/);
  assert.equal(first.credentialId,repeat.credentialId);
  assert.notEqual(first.credentialId,second.credentialId);
  assert.equal(first.principal,second.principal);
});
