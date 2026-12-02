import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { CloudflareAssertionVerifier } from "../src/security/CloudflareAssertionVerifier.ts";
import { IdentityPermissions } from "../src/security/IdentityPermissions.ts";
import { TrustedJwt } from "../src/security/TrustedJwt.ts";
import { MockOAuthAcceptance } from "./fixtures/mock-oauth-acceptance.mjs";
import { MockOAuthTransport } from "./fixtures/mock-oauth-transport.mjs";

// Synthetic edge simulation only. No real endpoint, provider key or database.
test("mock OAuth bearer baseline requires independently verified signed admission", async t => {
 const issuer="https://test.cloudflareaccess.com", audience="a".repeat(64);
 const resource="https://pmcp.gunesis.net/mcp";
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const {privateKey:wrongKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"synthetic",alg:"RS256"};
 const principal=await TrustedJwt.principal(issuer,"reader");
 const verifier=new CloudflareAssertionVerifier({issuer,audience,permissions:new IdentityPermissions([principal],[])});
 const originalFetch=globalThis.fetch;
 let keyRequests=0;
 globalThis.fetch=async(url,options)=>{
  assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
  assert.equal(options.redirect,"manual");
  keyRequests++;
  return Response.json({keys:[jwk]});
 };
 try {
  const now=Math.floor(Date.now()/1000);
  const sign=(claims={},key=privateKey)=>new SignJWT({
   iss:issuer,aud:[audience],sub:"reader",type:"app",iat:now-60,exp:now+300,...claims
  }).setProtectedHeader({alg:"RS256",kid:"synthetic"}).sign(key);
  const valid=await sign();
  const cases=[
   ["valid",valid,audience,true],
   ["invalid signature",await sign({},wrongKey),audience,false],
   ["wrong signed audience",await sign({aud:["b".repeat(64)]}),audience,false],
   ["wrong issuer",await sign({iss:"https://other.cloudflareaccess.com"}),audience,false],
   ["expired",await sign({exp:now-1}),audience,false],
   ["unapproved principal",await sign({sub:"unknown"}),audience,false],
   ["missing trusted audience",valid,undefined,false],
   ["wrong trusted audience",valid,"b".repeat(64),false]
  ];
  for(const [name,assertion,edgeAudience,expected] of cases){
   await t.test(name,async()=>{
    const calls=[];
    let admitted=0,refused=0;
    const envelope=(status,body,extra={})=>({status,body,contentType:"application/json",redirected:false,cors:true,...extra});
    const transport=new MockOAuthTransport(async(kind,data)=>{
     if(kind==="register")return envelope(201,JSON.stringify({client_id:"synthetic-client"}));
     if(kind==="exchange")return envelope(200,JSON.stringify({access_token:"synthetic-original-access",refresh_token:"synthetic-original-refresh",token_type:"Bearer",expires_in:900}));
     assert.equal(kind,"bearer");
     assert.equal(data.resource,resource);
     assert.equal(data.credentials,"omit");
     assert.equal(data.redirect,"error");
     calls.push(data.authorization);
     // Synthetic edge rejects absent/invalid bearer before assertion admission.
     if(data.authorization!=="Bearer synthetic-original-access")return envelope(401,"INVALID_TOKEN",{bearerRejection:true});
     // Caller headers deliberately claim the expected audience and identity.
     // Only the separate simulated invocation context can supply edgeAudience.
     const request=new Request(resource,{headers:{"cf-access-aud":audience,"cf-access-authenticated-user-email":"reader@example.invalid","cf-access-jwt-assertion":assertion}});
     let identity;
     try {identity=await verifier.verify(request.headers.get("cf-access-jwt-assertion"),edgeAudience);}
     catch(error){
      assert.equal(error.message,"Invalid access token");
      refused++;
      // Assertion failure is not proof of original bearer rejection.
      return envelope(503,"ADMISSION_UNAVAILABLE");
     }
     assert.equal(identity.principal,principal);
     assert.deepEqual(identity.scopes,["pmcp:read"]);
     admitted++;
     return envelope(200,"AUTH_VERIFIED",{assertionVerified:true});
    },10000);
    const machine=new MockOAuthAcceptance({io:(k,d)=>transport.request(k,d),marker:new Map(),lock:fn=>fn(),clock:()=>1000,deadline:500000});
    assert.equal(await machine.register(true),"registered");
    const pending=machine.begin(true);
    assert.ok(pending);
    assert.equal(await machine.callback("code=synthetic-code&state="+pending.state,true,()=>true),"issued");
    assert.equal(await machine.baseline(),expected?"baseline-passed":"containment-required");
    assert.deepEqual(calls,[undefined,"Bearer synthetic-invalid","Bearer synthetic-original-access"]);
    assert.equal(admitted,expected?1:0);
    assert.equal(refused,expected?0:1);
   });
  }
  assert.equal(keyRequests,1);
 } finally {globalThis.fetch=originalFetch;}
});
