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
  const read=await TrustedJwt.principal(issuer,"reader"),write=await TrustedJwt.principal(issuer,"writer");
  const verifier=new CloudflareAssertionVerifier({issuer,audience,permissions:new IdentityPermissions([read],[write])});
  const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,options)=>{
    calls++;
    assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
    assert.equal(options.redirect,"error");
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
    assert.deepEqual((await verifier.verify(await sign({sub:"writer"}),audience)).scopes,["pmcp:write"]);
    for(const claims of [{sub:"unknown",scope:"pmcp:write"},{sub:""},{type:"org"},{aud:["b".repeat(64)]},{aud:[audience,"b".repeat(64)]},{iss:"https://other.cloudflareaccess.com"},{exp:now-1},{iat:now+60}]){
      await assert.rejects(verifier.verify(await sign(claims),audience));
    }
    assert.equal(calls,1);
  }finally{globalThis.fetch=original;}
});
