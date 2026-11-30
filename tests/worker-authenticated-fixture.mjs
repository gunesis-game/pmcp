// Local-only fixture. Never deploy this entry point.
import assert from "node:assert/strict";
import {tursoAcceptance} from "./worker-turso-fixture.mjs";
import {crossRequest} from "./worker-cross-request-fixture.mjs";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {WorkerFetchTransport} from "../src/transport/WorkerFetchTransport.ts";
import {WorkerInstance} from "../src/application/WorkerInstance.ts";
import {BundledKnowledgeSchema} from "../src/storage/BundledKnowledgeSchema.ts";
import {BundledGuides} from "../src/tools/BundledGuides.ts";
import {DatabaseConsumptionBudget} from "../src/storage/DatabaseConsumptionBudget.ts";

async function acceptance(){
 const resource="https://pmcp.example/mcp",issuer="https://auth.example";
 const {publicKey,privateKey}=await generateKeyPair("ES256");
 const jwk={...await exportJWK(publicKey),kid:"local",alg:"ES256",use:"sig"};
 const now=Math.floor(Date.now()/1000);
 const sign=(scope,aud=resource)=>new SignJWT({iss:issuer,aud,sub:"local-reader",client_id:"local",jti:crypto.randomUUID(),scope,iat:now,exp:now+300})
  .setProtectedHeader({alg:"ES256",kid:"local",typ:"at+jwt"}).sign(privateKey);
 const reader=await sign("pmcp:read"),writer=await sign("pmcp:write"),wrong=await sign("pmcp:read","https://other.example");
 let keys=0,checks=0,transactions=0,queries=0,unexpected=0,revoked=false,outage=false;
 const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  if(String(url)===issuer+"/keys"){keys++;return Response.json({keys:[jwk]});}
  if(String(url)===issuer+"/introspect"){
   checks++;
   assert.equal(options.method,"POST");
   assert.equal(new Headers(options.headers).get("authorization"),"Basic "+btoa("local:synthetic"));
   assert.ok([reader,writer].includes(options.body.get("token")));
   if(outage)return new Response("private fixture failure",{status:503});
   return Response.json({active:!revoked});
  }
  unexpected++;throw Error("Unexpected outbound request.");
 };
 let app;
 try{
  // Simulated existing schema only; this is not a Turso transport test.
  const rows=BundledKnowledgeSchema.source.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean).map(sql=>{
   const match=/^CREATE (TABLE|INDEX) ([a-z_][a-z0-9_]*)/.exec(sql);
   assert.ok(match);
   return {type:match[1].toLowerCase(),name:match[2],sql};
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
  const consumption=new DatabaseConsumptionBudget({transactions:1,statements:100,returnedRows:1000,affectedRows:100,bytes:1048576});
  const instance=new WorkerInstance(async()=>{
   app=PmcpApplication.forWorker({database,consumption,resource,issuer,jwksUri:issuer+"/keys",
    introspection:{endpoint:issuer+"/introspect",clientId:"local",clientSecret:"synthetic"},origins:[]});
   const transport=new WorkerFetchTransport(app,resource);
   return {fetch:(request,peer)=>transport.fetch(request,peer),close:()=>app.close()};
  });
  const send=request=>instance.fetch(request,{},"192.0.2.1");
  let id=0;
  const call=(token,method="tools/list",params)=>send(new Request(resource,{method:"POST",headers:{Host:"pmcp.example","Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify({jsonrpc:"2.0",id:++id,method,...(params?{params}:{})})}));
  const status=async(response,expected)=>{
   assert.equal(response.headers.get("cache-control"),"no-store");
   const body=await response.text();assert.equal(response.status,expected,body);return body;
  };
  const message=async(response)=>{
   const body=await status(response,200);
   const json=JSON.parse(response.headers.get("content-type").includes("text/event-stream")?body.split("\n").find(line=>line.startsWith("data: ")).slice(6):body);
   assert.equal(json.id,id);assert.equal(json.error,undefined);return json.result;
  };
  await status(await send(new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{headers:{Host:"pmcp.example"}})),200);
  await status(await call(),401);
  assert.deepEqual([keys,checks,transactions],[0,0,0]);
  const listed=await message(await call(reader));
  assert.deepEqual(listed.tools.map(tool=>tool.name).sort(),["get_knowledge","search_guide","search_knowledge","write_guide","write_knowledge"]);
  const guide=async(token,name)=>message(await call(token,"tools/call",{name,arguments:{}}));
  assert.equal((await guide(reader,"search_guide")).content[0].text,BundledGuides.search);
  assert.equal((await guide(writer,"write_guide")).content[0].text,BundledGuides.write);
  for(const [token,name] of [[reader,"write_guide"],[writer,"search_guide"]]){
   const result=await guide(token,name);assert.equal(result.isError,true);assert.match(result.content[0].text,/^# Error: FORBIDDEN\n/);
  }
  assert.deepEqual([transactions,queries,checks,keys],[1,2,5,1]);
  assert.throws(()=>consumption.begin("read"),/Aggregate database budget exhausted/);
  await status(await call(wrong),401);assert.equal(checks,5);
  revoked=true;await status(await call(reader),401);assert.equal(checks,6);
  revoked=false;outage=true;
  assert.doesNotMatch(await status(await call(reader),503),/private fixture failure/);
  assert.equal(checks,7);
  assert.deepEqual([transactions,queries,unexpected],[1,2,0]);
 }finally{await app?.close();globalThis.fetch=original;}
}

export default {async fetch(request){
 if(new URL(request.url).pathname==="/integrated"){
  try{return Response.json({message:"Integrated production entry acceptance passed.",metrics:await tursoAcceptance(true)});}
  catch(error){console.error(error);return new Response("Integrated production entry acceptance failed.",{status:500});}
 }
 if(new URL(request.url).pathname==="/turso"){
  try{await tursoAcceptance();return new Response("Turso SDK acceptance passed.");}
  catch(error){console.error(error);return new Response("Turso SDK acceptance failed.",{status:500});}
 }
 if(new URL(request.url).pathname.startsWith("/cross/"))return crossRequest(request);
 // Run sequentially within one actual workerd request context. Cross-context
 // caching and concurrency are separate acceptance targets.
 try{await acceptance();return new Response("Authenticated local acceptance passed.");}
 catch(error){console.error(error);return new Response("Authenticated local acceptance failed.",{status:500});}
}};
