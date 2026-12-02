import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {SyntheticBrowserAcceptance} from "../src/transport/SyntheticBrowserAcceptance.ts";
import {TrustedJwt} from "../src/security/TrustedJwt.ts";
import worker from "../worker.ts";
const resource="https://pmcp.gunesis.net/mcp",issuer="https://test.cloudflareaccess.com",aud="a".repeat(64),start="?pmcp_synthetic85b=start";
const before=Date.parse("2026-12-02T22:29:00Z");
const req=(suffix=start,token="",markers={},method="GET")=>Object.assign(new Request(resource+suffix,{method,headers:{"cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":token,...markers}}),{cf:{colo:"TEST"}});
test("aligned synthetic browser handler preserves authentication for ordinary and marked peers",async()=>{
 const principal=await TrustedJwt.principal(issuer,"reader");
 const env={PMCP_FREE_TIER_VERIFIED:"false",PMCP_RESOURCE_URL:resource,PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:aud,PMCP_READ_PRINCIPALS:principal};
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
 const now=Math.floor(Date.now()/1000);
 const sign=(sub,claims={})=>new SignJWT({iss:issuer,aud:[aud],sub,type:"app",iat:now,exp:now+300,...claims}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const token=await sign("reader"),unknown=await sign("unknown"),expired=await sign("reader",{iat:now-300,exp:now-1});
 let time=before,calls=0;const logs=[];
 const fresh=()=>new SyntheticBrowserAcceptance(()=>time,line=>logs.push(JSON.parse(line)));
 const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(String(url),issuer+"/cdn-cgi/access/certs");assert.equal(options.redirect,"manual");return Response.json({keys:[jwk]});};
 try{
  for(const markers of [{},{"cf-worker":"synthetic.example"},{"x-real-ip":"192.0.2.2"},{"cf-worker":"synthetic.example","x-real-ip":"192.0.2.2"}]){
   const peer=Object.keys(markers).length?"peer_shared":"peer_ordinary";
   for(const [credential,audience,category] of [[token,undefined,"edge_audience_rejected"],[token,"b".repeat(64),"edge_audience_rejected"],["",aud,"assertion_missing"],["bad",aud,"assertion_rejected"],[unknown,aud,"assertion_rejected"],[expired,aud,"assertion_rejected"]]){
    logs.length=0;
    assert.equal(await fresh().fetch(req(start,credential,markers),env,audience),undefined);
    assert.deepEqual(logs.map(x=>x.category),["synthetic_entered",peer,category]);
    assert.ok(logs.every(x=>Object.keys(x).sort().join(",")==="category,event"&&x.event==="pmcp_synthetic85b_browser"));
   }
   logs.length=0;const response=await fresh().fetch(req(start,token,markers),env,aud);
   assert.equal(response.status,200);assert.deepEqual(logs.map(x=>x.category),["synthetic_entered",peer,"synthetic_admitted"]);
   assert.equal(response.headers.get("cache-control"),"no-store");assert.equal(response.headers.get("referrer-policy"),"no-referrer");assert.match(response.headers.get("content-security-policy"),/default-src 'none'/);
   const body=await response.text();assert.ok(!body.includes(token));assert.ok(!body.includes(principal));assert.match(body,/history.replaceState/);
   const js=body.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];assert.doesNotThrow(()=>new Function(js));
   const denied=await worker.fetch(req("",token,markers),env,{access:{aud}});assert.equal(denied.status,503);assert.equal(await denied.text(),"Request unavailable.");
  }
  logs.length=0;const h=fresh();
  for(const suffix of ["","?code=real",start+"&extra=1","?pmcp_synthetic85b=callback&synthetic_code=synthetic85&state=bad","/other"+start])assert.equal(await h.fetch(req(suffix,token),env,aud),undefined);
  assert.equal(await h.fetch(req(start,token,{},"POST"),env,aud),undefined);
  assert.equal(await h.fetch(req(start,token),{...env,PMCP_FREE_TIER_VERIFIED:"true"},aud),undefined);assert.equal(logs.length,0);
  const beforeCalls=calls;
  for(const suffix of [start,"?pmcp_synthetic85b=transit","?pmcp_synthetic85b=callback&synthetic_code=synthetic85&state="+"a".repeat(64),start])assert.equal((await h.fetch(req(suffix,token,{"x-real-ip":"192.0.2.2"}),env,aud)).status,200);
  assert.equal(calls,beforeCalls+1);assert.equal(logs.length,12);assert.equal(await h.fetch(req(start,token),env,aud),undefined);assert.equal(logs.length,12);
  time=Date.parse("2026-12-02T22:30:00Z");assert.equal(await fresh().fetch(req(start,token,{"cf-worker":"synthetic.example"}),env,aud),undefined);assert.equal(logs.length,12);
 }finally{globalThis.fetch=original;}
});
