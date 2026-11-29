import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { TokenIntrospection } from "../src/security/TokenIntrospection.ts";
import { OAuthTokenVerifier } from "../src/security/OAuthTokenVerifier.ts";

const issuer = "https://auth.example";
const resource = "https://pmcp.example/mcp";
const endpoint = issuer + "/introspect";

test("valid signed token is checked online every time and revocation takes effect without caching", async t => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...await exportJWK(publicKey), kid: "key", alg: "ES256" };
  const now = Math.floor(Date.now()/1000);
  const token = await new SignJWT({ iss: issuer, aud: resource, sub: "alice", client_id: "agent",
    jti: "token-id", scope: "pmcp:read", iat: now, exp: now+300 })
    .setProtectedHeader({ alg: "ES256", kid: "key", typ: "at+jwt" }).sign(privateKey);
  let active = true;
  let checks = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === issuer + "/keys") return Response.json({ keys: [jwk] });
    assert.equal(String(url), endpoint);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.body.get("token"), token);
    assert.equal(init.headers.Authorization, "Basic " + btoa("pmcp:secret"));
    checks++;
    return Response.json({ active });
  });
  const introspection = new TokenIntrospection({ endpoint, clientId: "pmcp", clientSecret: "secret" });
  const verifier = new OAuthTokenVerifier({ issuer, resource, jwksUri: issuer + "/keys", introspection });
  await verifier.verifyAccessToken(token);
  active = false;
  await assert.rejects(verifier.verifyAccessToken(token), /Invalid access token/);
  assert.equal(checks, 2);
  await assert.rejects(verifier.verifyAccessToken("malformed"), /Invalid access token/);
  assert.equal(checks, 2);
});

test("introspection refuses malformed responses, oversize, backend errors and insecure endpoints", async t => {
  let clock=0;
  const introspection = new TokenIntrospection({ endpoint, clientId: "pmcp", clientSecret: "secret" },()=>clock);
  const responses = [
    () => Response.json({ active: "true" }),
    () => Response.json({ active: true, padding: "a".repeat(17000) }),
    () => new Response("private error", { status: 503 }),
    () => { throw new Error("private network detail"); }
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()());
  for (let i = 0; i < 4; i++) {await assert.rejects(introspection.active("token"), /Token status unavailable/);clock+=30000;}
  assert.equal(responses.length,0);
  assert.throws(() => new TokenIntrospection({ endpoint: "http://auth.example", clientId: "pmcp", clientSecret: "secret" }), /configuration/);
  assert.throws(() => new OAuthTokenVerifier({ issuer, resource, jwksUri: issuer+"/keys" }), /introspection is required/);
});

test("introspection rejects ambiguous duplicate active fields and invalid UTF-8",async t=>{
 let clock=0;
 const introspection=new TokenIntrospection({endpoint,clientId:"pmcp",clientSecret:"secret"},()=>clock);
 const responses=[
  new Response('{"active":false,"active":true}',{headers:{"Content-Type":"application/json"}}),
  new Response(new Uint8Array([123,34,97,99,116,105,118,101,34,58,116,114,117,101,44,255,125]),{headers:{"Content-Type":"application/json"}}),
  Response.json({active:false}),
  Response.json({active:true})
 ];
 t.mock.method(globalThis,"fetch",async()=>responses.shift());
 for(let i=0;i<2;i++){await assert.rejects(introspection.active("token"),/Token status unavailable/);clock+=30000;}
 assert.equal(await introspection.active("token"),false);
 assert.equal(await introspection.active("token"),true);
});
