import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { CloudflareAssertionVerifier } from "../src/security/CloudflareAssertionVerifier.ts";
import { IdentityPermissions } from "../src/security/IdentityPermissions.ts";
import { TrustedJwt } from "../src/security/TrustedJwt.ts";

test("Cloudflare assertions require trusted edge audience, application claims and independent identity grants",async()=>{
  const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64);
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
  const read=await TrustedJwt.principal(issuer,"reader"),write=await TrustedJwt.principal(issuer,"writer"),both=await TrustedJwt.principal(issuer,"both");
  const verifier=new CloudflareAssertionVerifier({issuer,audience,permissions:new IdentityPermissions([read,both],[write,both])});
  const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,options)=>{
    calls++;
    assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
    assert.equal(options.redirect,"manual");
    return Response.json({keys:[jwk]});
  };
  const now=Math.floor(Date.now()/1000);
  const sign=(claims={})=>new SignJWT({iss:issuer,aud:[audience],sub:"reader",type:"app",iat:now,exp:now+300,...claims}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
  try{
    const token=await sign();
    await assert.rejects(verifier.verify(token,undefined));
    await assert.rejects(verifier.verify(token,"b".repeat(64)));
    assert.equal(calls,0);
    assert.deepEqual((await verifier.verify(token,audience)).scopes,["pmcp:read"]);
    // A previously admitted signed assertion and cached keys never substitute
    // for a fresh trusted edge invocation. This is not live OAuth revocation.
    await assert.rejects(verifier.verify(token,undefined),{message:"Invalid access token"});
    await assert.rejects(verifier.verify(token,"b".repeat(64)),{message:"Invalid access token"});
    assert.equal(calls,1);
    assert.deepEqual((await verifier.verify(token,audience)).scopes,["pmcp:read"]);
    assert.deepEqual((await verifier.verify(await sign({sub:"writer"}),audience)).scopes,["pmcp:write"]);
    assert.deepEqual((await verifier.verify(await sign({sub:"both"}),audience)).scopes,["pmcp:read","pmcp:write"]);
    assert.deepEqual((await verifier.verify(await sign({scope:"pmcp:write"}),audience)).scopes,["pmcp:read"]);
    for(const claims of [{sub:"unknown",scope:"pmcp:write"},{sub:""},{type:"org"},{aud:["b".repeat(64)]},{aud:[audience,"b".repeat(64)]},{iss:"https://other.cloudflareaccess.com"},{exp:now-1},{iat:now+60}]){
      await assert.rejects(verifier.verify(await sign(claims),audience));
    }
    assert.equal(calls,1);
    for(const claims of [{nbf:now+60},{iat:now+300,exp:now+300},{iat:now+301,exp:now+300},{iat:now-0.5},{exp:now+300.5}]){
      await assert.rejects(verifier.verify(await sign(claims),audience),{message:"Invalid access token"});
    }
    const {privateKey:otherKey}=await generateKeyPair("RS256");
    const forged=await new SignJWT({iss:issuer,aud:[audience],sub:"reader",type:"app",iat:now,exp:now+300})
      .setProtectedHeader({alg:"RS256",kid:"test"}).sign(otherKey);
    await assert.rejects(verifier.verify(forged,audience),{message:"Invalid access token"});
    assert.equal(calls,1);
  }finally{globalThis.fetch=original;}
});
