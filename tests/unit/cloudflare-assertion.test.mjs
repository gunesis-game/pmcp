import {signingFixture,signJwt} from "../helpers/jwt.mjs";
import {generateKeyPair} from "jose";
import test from "node:test";
import assert from "node:assert/strict";
import { CloudflareAssertionVerifier } from "../../src/security/CloudflareAssertionVerifier.ts";
import { TrustedJwt } from "../../src/security/TrustedJwt.ts";

test("Cloudflare assertions require trusted edge audience, application claims and a Gmail email; every admitted identity reads and writes",async()=>{
  const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64);
  const {privateKey,jwk}=await signingFixture("RS256","test");

  const verifier=new CloudflareAssertionVerifier({issuer,audience});
  const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,options)=>{
    calls++;
    assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
    assert.equal(options.redirect,"manual");
    return Response.json({keys:[jwk]});
  };
  const now=Math.floor(Date.now()/1000);
  const sign=(claims={})=>signJwt({iss:issuer,aud:[audience],sub:"reader",email:"reader.fixture@gmail.com",type:"app",iat:now,exp:now+300,...claims},{alg:"RS256",kid:"test"},privateKey);
  try{
    const token=await sign();
    await assert.rejects(verifier.verify(token,undefined));
    await assert.rejects(verifier.verify(token,"b".repeat(64)));
    assert.equal(calls,0);
    const admitted=await verifier.verify(token,audience);
    assert.deepEqual(admitted.scopes,["pmcp:read","pmcp:write"]);
    assert.equal(admitted.principal,await TrustedJwt.principal(issuer,"reader"));
    // A previously admitted signed assertion and cached keys never substitute
    // for a fresh trusted edge invocation. This is not live OAuth revocation.
    await assert.rejects(verifier.verify(token,undefined),{message:"Invalid access token"});
    await assert.rejects(verifier.verify(token,"b".repeat(64)),{message:"Invalid access token"});
    assert.equal(calls,1);
    assert.deepEqual((await verifier.verify(token,audience)).scopes,["pmcp:read","pmcp:write"]);
    // Any subject the Access policy admitted is granted; caller scope claims are ignored.
    assert.deepEqual((await verifier.verify(await sign({sub:"another-admitted-user"}),audience)).scopes,["pmcp:read","pmcp:write"]);
    assert.deepEqual((await verifier.verify(await sign({scope:"pmcp:read"}),audience)).scopes,["pmcp:read","pmcp:write"]);
    // Gmail is case-insensitive; any other or missing address is rejected.
    assert.deepEqual((await verifier.verify(await sign({email:"Reader.Fixture@Gmail.com"}),audience)).scopes,["pmcp:read","pmcp:write"]);
    for(const email of [undefined,"",42,"reader@example.com","reader@googlemail.com","reader@gmail.com.example","reader@sub.gmail.com",
      "reader+tag@gmail.com","reader..fixture@gmail.com",".reader@gmail.com","reader@gmail.com ","a".repeat(250)+"@gmail.com"]){
      await assert.rejects(verifier.verify(await sign({email}),audience),{message:"Invalid access token"},String(email));
    }
    for(const claims of [{sub:""},{type:"org"},{aud:["b".repeat(64)]},{aud:[audience,"b".repeat(64)]},{iss:"https://other.cloudflareaccess.com"},{exp:now-1},{iat:now+60}]){
      await assert.rejects(verifier.verify(await sign(claims),audience));
    }
    assert.equal(calls,1);
    for(const claims of [{nbf:now+60},{iat:now+300,exp:now+300},{iat:now+301,exp:now+300},{iat:now-0.5},{exp:now+300.5}]){
      await assert.rejects(verifier.verify(await sign(claims),audience),{message:"Invalid access token"});
    }
    const {privateKey:otherKey}=await generateKeyPair("RS256");
    const forged=await signJwt({iss:issuer,aud:[audience],sub:"reader",type:"app",iat:now,exp:now+300},{alg:"RS256",kid:"test"},otherKey);
    await assert.rejects(verifier.verify(forged,audience),{message:"Invalid access token"});
    assert.equal(calls,1);
  }finally{globalThis.fetch=original;}
});
