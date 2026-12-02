import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPair, exportJWK, SignJWT, CompactSign } from "jose";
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

test("OAuth principal identity is stable across verified tokens", async () => {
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
  assert.equal(first.principal,repeat.principal);
  assert.equal(first.principal,second.principal);
});

test("JWKS retrieval rejects oversized and ambiguous responses before signature verification",async t=>{
 const {privateKey,publicKey}=await generateKeyPair("ES256");
 const jwk={...await exportJWK(publicKey),kid:"key",alg:"ES256",use:"sig"};
 const now=Math.floor(Date.now()/1000);
 const token=await new SignJWT({iss:issuer,aud:resource,sub:"alice",client_id:"agent",jti:"id",scope:"pmcp:read",iat:now,exp:now+300}).setProtectedHeader({alg:"ES256",kid:"key",typ:"at+jwt"}).sign(privateKey);
 const responses=[
  ()=>Response.json({keys:[jwk],padding:"x".repeat(65536)}),
  ()=>new Response('{"keys":[],"keys":'+JSON.stringify([jwk])+'}',{headers:{"Content-Type":"application/json"}}),
  ()=>Response.json({keys:Array.from({length:65},()=>jwk)}),
  ()=>new Response("redirect",{status:302,headers:{Location:"https://untrusted.example/keys"}}),
  ()=>Response.json({keys:[jwk]})
 ];
 let checks=0;
 t.mock.method(globalThis,"fetch",async(url,options)=>{
  assert.equal(String(url),issuer+"/keys");
  assert.equal(options.redirect,"manual");
  assert.equal(options.cache,"no-store");
  return responses.shift()();
 });
 let clock=0;
 const verifier=new OAuthTokenVerifier({issuer,resource,jwksUri:issuer+"/keys",introspection:{active:async()=>{checks++;return true;}}},()=>clock);
 for(let i=0;i<4;i++){await assert.rejects(verifier.verifyAccessToken(token),/Token verification unavailable/);clock+=30000;}
 assert.equal(responses.length,1);
 assert.equal(checks,0);
 assert.deepEqual((await verifier.verifyAccessToken(token)).scopes,["pmcp:read"]);
 assert.equal(checks,1);
});

test("ambiguous JWT JSON and sender-constrained tokens fail before provider access",async t=>{
 const {privateKey,publicKey}=await generateKeyPair("ES256");
 const jwk={...await exportJWK(publicKey),kid:"key",alg:"ES256",use:"sig"};
 let fetches=0,checks=0;
 t.mock.method(globalThis,"fetch",async()=>{fetches++;return Response.json({keys:[jwk]});});
 const verifier=new OAuthTokenVerifier({issuer,resource,jwksUri:issuer+"/keys",introspection:{active:async()=>{checks++;return true;}}});
 const now=Math.floor(Date.now()/1000);
 const claims={iss:issuer,aud:resource,sub:"alice",client_id:"agent",jti:"id",scope:"pmcp:read",iat:now,exp:now+300};
 const sign=source=>new CompactSign(new TextEncoder().encode(source)).setProtectedHeader({alg:"ES256",kid:"key",typ:"at+jwt"}).sign(privateKey);
 const duplicate=await sign(JSON.stringify(claims).slice(0,-1)+',"scope":"pmcp:write"}');
 const constrained=await sign(JSON.stringify({...claims,cnf:{jkt:"thumbprint"}}));
 const valid=await sign(JSON.stringify(claims));
 const parts=valid.split(".");
 for(const token of [duplicate,constrained,parts[0]+"."+parts[1]+"."+parts[2]+"="]){
  await assert.rejects(verifier.verifyAccessToken(token),/Invalid access token/);
 }
 // The valid bearer credential is reusable, but checked online each time.
 assert.equal(fetches,0);
 assert.equal(checks,0);
 await verifier.verifyAccessToken(valid);
 await verifier.verifyAccessToken(valid);
 assert.equal(checks,2);
 assert.equal(fetches,1);
});
