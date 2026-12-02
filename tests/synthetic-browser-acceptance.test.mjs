import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {SyntheticBrowserAcceptance} from "../src/transport/SyntheticBrowserAcceptance.ts";
import {TrustedJwt} from "../src/security/TrustedJwt.ts";
import worker from "../worker.ts";
const resource="https://pmcp.gunesis.net/mcp",issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
const before=Date.parse("2026-12-02T21:24:00Z");
const req=(suffix="",token="",method="GET")=>Object.assign(new Request(resource+suffix,{method,headers:{"cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":token}}),{cf:{colo:"TEST"}});
test("synthetic browser handler requires exact route, deadline, trusted audience and signed read principal",async()=>{
 const principal=await TrustedJwt.principal(issuer,"reader");
 const env={PMCP_FREE_TIER_VERIFIED:"false",PMCP_RESOURCE_URL:resource,PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:aud,PMCP_READ_PRINCIPALS:principal};
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
 const now=Math.floor(Date.now()/1000);
 const sign=sub=>new SignJWT({iss:issuer,aud:[aud],sub,type:"app",iat:now,exp:now+300}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const token=await sign("reader");
 let calls=0,time=before;
 const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(String(url),issuer+"/cdn-cgi/access/certs");assert.equal(options.redirect,"manual");return Response.json({keys:[jwk]});};
 try{
  const handler=new SyntheticBrowserAcceptance(()=>time);
  const start="?pmcp_synthetic85=start";
  for(const suffix of ["","?code=real","?pmcp_synthetic85=start&extra=1","?pmcp_synthetic85=callback&synthetic_code=synthetic85&state=bad","/other"+start])assert.equal(await handler.fetch(req(suffix,token),env,aud),undefined);
  assert.equal(await handler.fetch(req(start,token,"POST"),env,aud),undefined);
  assert.equal(await handler.fetch(req(start,token),{...env,PMCP_FREE_TIER_VERIFIED:"true"},aud),undefined);
  assert.equal(await handler.fetch(req(start,token),env,undefined),undefined);
  assert.equal(await handler.fetch(req(start,"bad"),env,aud),undefined);
  assert.equal(calls,0);
  assert.equal(await handler.fetch(req(start,await sign("unknown")),env,aud),undefined);
  for(const suffix of [start,"?pmcp_synthetic85=transit","?pmcp_synthetic85=callback&synthetic_code=synthetic85&state="+"a".repeat(64)]){
   const res=await handler.fetch(req(suffix,token),env,aud);
   assert.equal(res.status,200);assert.equal(res.headers.get("cache-control"),"no-store");assert.equal(res.headers.get("referrer-policy"),"no-referrer");assert.match(res.headers.get("content-security-policy"),/default-src 'none'/);
   const body=await res.text();assert.ok(!body.includes(token));assert.ok(!body.includes(principal));assert.ok(!body.includes("a".repeat(64)));assert.match(body,/history.replaceState/);
   const js=body.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];assert.doesNotThrow(()=>new Function(js));
  }
  assert.equal(calls,1);
  time=Date.parse("2026-12-02T21:25:00Z");assert.equal(await handler.fetch(req(start,token),env,aud),undefined);
  assert.equal((await worker.fetch(req("",token),env,{access:{aud}})).status,503);
 }finally{globalThis.fetch=original;}
});
