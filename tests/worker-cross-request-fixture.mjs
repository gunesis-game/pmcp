// Local-only cross-request fixture; no real network or database.
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {WorkerFetchTransport} from "../src/transport/WorkerFetchTransport.ts";
import {WorkerInstance} from "../src/application/WorkerInstance.ts";
import {CloudflareIngress} from "../src/transport/CloudflareIngress.ts";
import {BundledKnowledgeSchema} from "../src/storage/BundledKnowledgeSchema.ts";
import {DatabaseConsumptionBudget} from "../src/storage/DatabaseConsumptionBudget.ts";

const resource="https://pmcp.example/mcp",issuer="https://auth.example";
const env={PMCP_FREE_TIER_VERIFIED:"true",PMCP_RESOURCE_URL:resource};
const realNow=Date.now.bind(Date);
let clockOffset=0,oldToken,keyOutage=false;
let jwk,token,revoked=false,outage=false,keys=0,checks=0,transactions=0,queries=0,unexpected=0,active=0,peak=0,starts=0,keyActive=0,keyPeak=0,starting=false,bodyCancelled=0,abortReads=0;
const rows=BundledKnowledgeSchema.source.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean).map(sql=>{
 const match=/^CREATE (TABLE|INDEX) ([a-z_][a-z0-9_]*)/.exec(sql);
 assert.ok(match);return {type:match[1].toLowerCase(),name:match[2],sql};
});
const database={async transaction(work,signal,mode){
 transactions++;assert.equal(mode,"read");signal?.throwIfAborted();
 return work({async query(sql){
  queries++;
  if(sql==="SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128")return rows;
  if(sql==="SELECT version FROM pmcp_schema LIMIT 2")return [{version:1}];
  unexpected++;throw Error("Unexpected query.");
 },async execute(){unexpected++;throw Error("Unexpected write.");}});
}};
const instance=new WorkerInstance(async()=>{
 starts++;starting=true;
 // Delay only the test factory, with a timer owned by the initiating request.
 try{await new Promise(resolve=>setTimeout(resolve,500));}finally{starting=false;}
 const app=PmcpApplication.forWorker({database,resource,issuer,jwksUri:issuer+"/keys",
  introspection:{endpoint:issuer+"/introspect",clientId:"local",clientSecret:"synthetic"},origins:[],
  consumption:new DatabaseConsumptionBudget({transactions:1,statements:100,returnedRows:1000,affectedRows:100,bytes:1048576})});
 const transport=new WorkerFetchTransport(app,resource);
 return {fetch:(request,peer)=>transport.fetch(request,peer),close:()=>app.close()};
});
const ingress=new CloudflareIngress(instance);

// Only plain fixture state persists. Every provider Response and timer belongs
// to the request that invoked fetch. Unexpected network calls fail closed.
async function provider(url,options){
 if(String(url)===issuer+"/keys"){
  keys++;keyActive++;keyPeak=Math.max(keyPeak,keyActive);
  try{
   await new Promise(resolve=>setTimeout(resolve,500));
   if(keyOutage)return new Response("private key fixture failure",{status:503});
   return Response.json({keys:[jwk]});
  }finally{keyActive--;}
 }
 if(String(url)===issuer+"/introspect"){
  checks++;active++;peak=Math.max(peak,active);
  try{
   assert.equal(options.method,"POST");
   assert.equal(new Headers(options.headers).get("authorization"),"Basic "+btoa("local:synthetic"));
   assert.ok([token,oldToken].includes(options.body.get("token")));
   await new Promise(resolve=>setTimeout(resolve,80));
   if(outage)return new Response("private fixture failure",{status:503});
   return Response.json({active:!revoked&&options.body.get("token")===token});
  }finally{active--;}
 }
 unexpected++;throw Error("Unexpected outbound request.");
}
export async function crossRequest(request){
 const path=new URL(request.url).pathname;
 if(path==="/cross/setup"){
  assert.equal(token,undefined);
  const {publicKey,privateKey}=await generateKeyPair("ES256");
  jwk={...await exportJWK(publicKey),kid:"cross",alg:"ES256",use:"sig"};
  const now=Math.floor(Date.now()/1000);
  token=await new SignJWT({iss:issuer,aud:resource,sub:"cross-reader",client_id:"local",jti:"cross",scope:"pmcp:read",iat:now,exp:now+300})
   .setProtectedHeader({alg:"ES256",kid:"cross",typ:"at+jwt"}).sign(privateKey);
  globalThis.fetch=provider;
  Date.now=()=>realNow()+clockOffset;
  return new Response("ready");
 }
 assert.ok(token);
 if(path==="/cross/stats")return Response.json({keys,checks,transactions,queries,unexpected,active,peak,starts,keyActive,keyPeak,starting,bodyCancelled,abortReads});
 if(path==="/cross/rotate"){
  oldToken=token;
  const {publicKey,privateKey}=await generateKeyPair("ES256");
  jwk={...await exportJWK(publicKey),kid:"rotated",alg:"ES256",use:"sig"};
  const now=Math.floor(Date.now()/1000);
  token=await new SignJWT({iss:issuer,aud:resource,sub:"cross-reader",client_id:"local",jti:"rotated",scope:"pmcp:read",iat:now,exp:now+600})
   .setProtectedHeader({alg:"ES256",kid:"rotated",typ:"at+jwt"}).sign(privateKey);
  return new Response("rotated");
 }
 if(path==="/cross/advance-cooldown"){clockOffset+=31000;return new Response("advanced");}
 if(path==="/cross/advance-expiry"){clockOffset+=301000;return new Response("advanced");}
 if(path==="/cross/key-outage"){keyOutage=true;return new Response("outage");}
 if(path==="/cross/key-recover"){keyOutage=false;return new Response("recovered");}
 if(path==="/cross/revoke"){revoked=true;return new Response("revoked");}
 if(path==="/cross/outage"){revoked=false;outage=true;return new Response("outage");}
 assert.ok(["/cross/list","/cross/anonymous","/cross/no-edge","/cross/oversize","/cross/declared","/cross/abort","/cross/pre-abort","/cross/ambiguous","/cross/old-token"].includes(path));
 const headers={Host:"pmcp.example","Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25","CF-Connecting-IP":"192.0.2.1",...(path==="/cross/anonymous"?{}:{Authorization:"Bearer "+(path==="/cross/old-token"?oldToken:token)})};
 const controller=new AbortController();
 let body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"});
 if(path==="/cross/declared")headers["Content-Length"]="262145";
 if(path==="/cross/ambiguous")body='{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/list"}';
 if(path==="/cross/oversize"||path==="/cross/abort"){
  body=new ReadableStream({
   pull(stream){
    if(path==="/cross/oversize")stream.enqueue(new Uint8Array(262145));
    else {abortReads++;controller.abort();}
   },
   cancel(){bodyCancelled++;}
  },{highWaterMark:0});
 }
 if(path==="/cross/pre-abort")controller.abort();
 const synthetic=new Request(resource,{method:"POST",headers,body,signal:controller.signal});
 // Synthetic metadata tests ingress logic, not real edge provenance.
 if(path!=="/cross/no-edge")Object.defineProperty(synthetic,"cf",{value:{}});
 return ingress.fetch(synthetic,env);
}
