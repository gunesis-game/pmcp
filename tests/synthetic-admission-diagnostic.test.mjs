import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {SyntheticAdmissionDiagnostic} from "../src/transport/SyntheticAdmissionDiagnostic.ts";
import {TrustedJwt} from "../src/security/TrustedJwt.ts";
import worker from "../worker.ts";
const resource="https://pmcp.gunesis.net/mcp",target=resource+"?pmcp_synthetic85=diagnose",issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
const before=Date.parse("2026-12-02T22:19:00Z");
const req=(headers={},url=target,method="GET",metadata=true)=>{
 const r=new Request(url,{method,headers:{"cf-connecting-ip":"192.0.2.1",...headers}});
 return metadata?Object.assign(r,{cf:{colo:"TEST"}}):r;
};
test("synthetic admission diagnostic is bounded, private, exact-route and never returns admission",async()=>{
 const principal=await TrustedJwt.principal(issuer,"reader");
 const env={PMCP_FREE_TIER_VERIFIED:"false",PMCP_RESOURCE_URL:resource,PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:aud,PMCP_READ_PRINCIPALS:principal};
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
 const now=Math.floor(Date.now()/1000);
 const token=await new SignJWT({iss:issuer,aud:[aud],sub:"reader",type:"app",iat:now,exp:now+300}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const logs=[];let time=before,calls=0;
 const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(String(url),issuer+"/cdn-cgi/access/certs");assert.equal(options.redirect,"manual");return Response.json({keys:[jwk]});};
 try{
 const fresh=()=>new SyntheticAdmissionDiagnostic(()=>time,line=>logs.push(line));
 const run=async(r,e,a,expected)=>{
  logs.length=0;assert.equal(await fresh().inspect(r,e,a),undefined);
  assert.deepEqual(logs.map(x=>JSON.parse(x)),["synthetic_entered",expected].map(category=>({event:"pmcp_synthetic85_admission",category})));
 };
 await run(req(),{...env,PMCP_RESOURCE_URL:"invalid"},aud,"configuration_rejected");
 await run(req({},target,"GET",false),env,aud,"edge_metadata_rejected");
 await run(req({"x-real-ip":"192.0.2.2"}),env,aud,"subrequest_rejected");
 await run(req(),env,undefined,"edge_audience_rejected");
 await run(req(),env,aud,"assertion_missing");
 await run(req({"cf-access-jwt-assertion":"bad"}),env,aud,"assertion_rejected");
 assert.equal(calls,0);
 await run(req({"cf-access-jwt-assertion":token}),env,aud,"synthetic_admitted");
 assert.equal(calls,1);
 logs.length=0;const d=fresh();
 for(const r of [req({},resource),req({},target+"&extra=1"),req({},target,"POST")])await d.inspect(r,env,aud);
 await d.inspect(req(),{...env,PMCP_FREE_TIER_VERIFIED:"true"},aud);assert.equal(logs.length,0);
 for(let i=0;i<3;i++)await d.inspect(req(),env,aud);
 assert.equal(logs.length,4);
 time=Date.parse("2026-12-02T22:20:00Z");await d.inspect(req(),env,aud);assert.equal(logs.length,4);
 const response=await worker.fetch(req({},resource),env,{access:{aud}});
 assert.equal(response.status,503);assert.equal(await response.text(),"Request unavailable.");
 }finally{globalThis.fetch=original;}
});
