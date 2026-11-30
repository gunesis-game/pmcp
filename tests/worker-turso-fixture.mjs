// Local-only simulated Turso HTTP provider. The actual pinned Session SDK
// owns serialization, cursor decoding, transaction state and baton handling.
import assert from "node:assert/strict";
import {PublicationFixture} from "./worker-publication-fixture.mjs";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import worker from "../worker.ts";
import {BundledGuides} from "../src/tools/BundledGuides.ts";
import {TursoSessionClient} from "../src/storage/TursoSessionClient.ts";
import {TursoKnowledgeDatabase} from "../src/storage/TursoKnowledgeDatabase.ts";
import {KnowledgeSchema} from "../src/storage/KnowledgeSchema.ts";
import {BundledKnowledgeSchema} from "../src/storage/BundledKnowledgeSchema.ts";

const credential=role=>"e30."+Buffer.from(JSON.stringify({id:"fixture",a:role})).toString("base64url")+".synthetic";
const ro=credential("ro"),rw=credential("rw");
const rows=BundledKnowledgeSchema.source.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean).map(sql=>{
 const match=/^CREATE (TABLE|INDEX) ([a-z_][a-z0-9_]*)/.exec(sql);
 assert.ok(match);return [match[1].toLowerCase(),match[2],sql];
});
const value=v=>typeof v==="number"?{type:"integer",value:String(v)}:{type:"text",value:v};
export async function tursoAcceptance(integrated=false){
 const original=globalThis.fetch;
 const sessions=new Map(),events=[];
 const publication=new PublicationFixture();
 let serial=0,unexpected=0,failCommit=false;
 let jwk,token,writer,checks=0,keys=0,revoked=false;
 const wire=[];
 const ok=(type,extra={})=>({type:"ok",response:{type,...extra}});
 const provider=async(url,options)=>{
  try{
   const target=new URL(String(url));
   if(integrated&&target.href==="https://auth.example/keys"){keys++;return Response.json({keys:[jwk]});}
   if(integrated&&target.href==="https://auth.example/introspect"){
    checks++;assert.equal(options.method,"POST");
    assert.equal(new Headers(options.headers).get("authorization"),"Basic "+btoa("fixture:synthetic"));
    assert.ok([token,writer].includes(options.body.get("token")));
    return Response.json({active:!revoked});
   }
   assert.equal(target.origin,"https://db.example");
   assert.equal(options.method,"POST");
   const auth=new Headers(options.headers).get("authorization");
   assert.ok([ "Bearer "+ro,"Bearer "+rw].includes(auth));
   const role=auth==="Bearer "+ro?"ro":"rw";
   const request=JSON.parse(options.body);
   let baton=request.baton;
   if(baton===null){baton="fixture-"+(++serial);sessions.set(baton,{role,active:false,fk:false});}
   const session=sessions.get(baton);assert.ok(session);assert.equal(session.role,role);
   if(target.pathname==="/v3/pipeline"){
    const results=[];
    for(const item of request.requests){
     if(item.type==="get_autocommit"){results.push(ok(item.type,{is_autocommit:!session.active}));continue;}
     if(item.type==="close"){events.push([role,"close"]);sessions.delete(baton);baton=null;results.push(ok(item.type));continue;}
     assert.equal(item.type,"sequence");events.push([role,item.sql]);
     switch(item.sql){
      case "PRAGMA foreign_keys=ON":assert.equal(role,"rw");session.fk=true;break;
      case "BEGIN":assert.equal(role,"ro");assert.equal(session.active,false);session.active=true;publication.begin(session);break;
      case "BEGIN IMMEDIATE":assert.equal(role,"rw");assert.ok(session.fk);assert.equal(session.active,false);session.active=true;publication.begin(session);break;
      case "COMMIT":
       assert.ok(session.active);session.active=false;publication.commit(session);
       if(failCommit){sessions.delete(baton);return new Response("simulated lost commit response",{status:503});}
       break;
      case "ROLLBACK":assert.ok(session.active);session.active=false;break;
      default:assert.fail("Unexpected sequence: "+item.sql);
     }
     results.push(ok(item.type));
    }
    return Response.json({baton,base_url:null,results});
   }
   assert.equal(target.pathname,"/v3/cursor");assert.ok(session.active);
   const steps=request.batch.steps;
   assert.ok(steps.length===1||steps.length===2);
   if(steps.length===2)assert.equal(steps[1].condition.type,"is_autocommit");
   const stmt=steps[0].stmt;events.push([role,stmt.sql]);
   let columns,data,affected=0;
   switch(stmt.sql){
    case "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128":
     assert.equal(role,"ro");columns=["type","name","sql"];data=rows;break;
    case "SELECT version FROM pmcp_schema LIMIT 2":
     assert.equal(role,"ro");columns=["version"];data=[[1]];break;
    case "SELECT revision FROM collection_heads WHERE collection=?":
     if(integrated){({columns,data,affected}=publication.query(session,stmt));break;}
     assert.fail("Unexpected collection lookup");
    case "PRAGMA foreign_keys":assert.equal(role,"rw");columns=["foreign_keys"];data=[[Number(session.fk)]];break;
    case "INSERT INTO collections VALUES (?)":
     assert.equal(role,"rw");assert.deepEqual(stmt.args,[{type:"text",value:"fixture"}]);columns=[];data=[];affected=1;break;
    default:if(integrated){({columns,data,affected}=publication.query(session,stmt));break;}assert.fail("Unexpected SQL: "+stmt.sql);
   }
   const entries=[{baton,base_url:null},{type:"step_begin",step:0,cols:columns.map(name=>({name,decltype:""}))},...data.map(row=>({type:"row",row:row.map(value)})),{type:"step_end",step:0,affected_row_count:affected}];
   return new Response(entries.map(entry=>JSON.stringify(entry)).join("\n")+"\n",{headers:{"Content-Type":"application/x-ndjson"}});
  }catch(error){unexpected++;throw error;}
 };
 globalThis.fetch=async(url,options)=>{
  const target=new URL(String(url));
  const response=await provider(url,options);
  if(integrated){
   // Responses are finite synthetic payloads. Clone only in the test harness.
   const bytes=(await response.clone().arrayBuffer()).byteLength;
   wire.push({kind:target.origin==="https://db.example"?"database":"oauth",requestBytes:new TextEncoder().encode(String(options?.body??"")).length,responseBytes:bytes});
  }
  return response;
 };
 try{
  if(integrated){
   const resource="https://pmcp.example/mcp",issuer="https://auth.example";
   const {publicKey,privateKey}=await generateKeyPair("ES256");
   jwk={...await exportJWK(publicKey),kid:"integrated",alg:"ES256",use:"sig"};
   const now=Math.floor(Date.now()/1000);
   token=await new SignJWT({iss:issuer,aud:resource,sub:"fixture",client_id:"fixture",jti:"integrated",scope:"pmcp:read",iat:now,exp:now+300})
    .setProtectedHeader({alg:"ES256",kid:"integrated",typ:"at+jwt"}).sign(privateKey);
   writer=await new SignJWT({iss:issuer,aud:resource,sub:"fixture-writer",client_id:"fixture",jti:"writer",scope:"pmcp:write",iat:now,exp:now+300})
    .setProtectedHeader({alg:"ES256",kid:"integrated",typ:"at+jwt"}).sign(privateKey);
   const env={PMCP_FREE_TIER_VERIFIED:"true",PMCP_RESOURCE_URL:resource,PMCP_OAUTH_ISSUER:issuer,PMCP_OAUTH_JWKS_URL:issuer+"/keys",
    PMCP_OAUTH_INTROSPECTION_URL:issuer+"/introspect",PMCP_OAUTH_INTROSPECTION_CLIENT_ID:"fixture",PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET:"synthetic",
    TURSO_DATABASE_URL:"turso://db.example",TURSO_AUTH_TOKEN:rw,TURSO_READ_ONLY_AUTH_TOKEN:ro,
    PMCP_DB_MAX_TRANSACTIONS:"5",PMCP_DB_MAX_STATEMENTS:"100",PMCP_DB_MAX_RETURNED_ROWS:"1000",PMCP_DB_MAX_AFFECTED_ROWS:"100",PMCP_DB_MAX_ACCOUNTED_BYTES:"1048576"};
   let id=0;
   const metrics=[];
   const send=async(method,params,authorized=true)=>{
    const start=wire.length;
    const started=performance.now();
    const request=new Request(resource,{method:"POST",headers:{Host:"pmcp.example","CF-Connecting-IP":"192.0.2.1","Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25",...(authorized?{Authorization:"Bearer "+(authorized==="writer"?writer:token)}:{})},body:JSON.stringify({jsonrpc:"2.0",id:++id,method,...(params?{params}:{})})});
    Object.defineProperty(request,"cf",{value:{}});
    const response=await worker.fetch(request,env);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const body=await response.text();
    const calls=wire.slice(start);
    const record={operation:params?.name??method,status:response.status,oauth:calls.filter(c=>c.kind==="oauth").length,database:calls.filter(c=>c.kind==="database").length,
     providerRequestBytes:calls.reduce((n,c)=>n+c.requestBytes,0),providerResponseBytes:calls.reduce((n,c)=>n+c.responseBytes,0),mcpResponseBytes:new TextEncoder().encode(body).length,localElapsedMs:Math.round(performance.now()-started)};
    metrics.push(record);
    if(response.status!==200)return {status:response.status,body};
    const message=JSON.parse(response.headers.get("content-type").includes("text/event-stream")?body.split("\n").find(line=>line.startsWith("data: ")).slice(6):body);
    assert.equal(message.id,id);assert.equal(message.error,undefined);
    return {status:200,result:message.result};
   };
   const metadata=new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{headers:{Host:"pmcp.example","CF-Connecting-IP":"192.0.2.1"}});
   Object.defineProperty(metadata,"cf",{value:{}});
   const discovered=await worker.fetch(metadata,env);assert.equal(discovered.status,200);await discovered.text();
   assert.equal((await send("tools/list",undefined,false)).status,401);
   assert.deepEqual([events.length,keys,checks],[0,0,0]);
   const listed=await send("tools/list");assert.equal(listed.status,200);
   assert.deepEqual(listed.result.tools.map(t=>t.name).sort(),["get_knowledge","search_guide","search_knowledge","write_guide","write_knowledge"]);
   assert.deepEqual(events.map(e=>e[1]),["BEGIN","SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128","SELECT version FROM pmcp_schema LIMIT 2","COMMIT","close"]);
   const guide=await send("tools/call",{name:"search_guide",arguments:{}});
   assert.equal(guide.result.content[0].text,BundledGuides.search);
   assert.equal(events.length,5);
   const denied=await send("tools/call",{name:"write_guide",arguments:{}});
   assert.equal(denied.result.isError,true);assert.match(denied.result.content[0].text,/^# Error: FORBIDDEN/);
   const missing=()=>send("tools/call",{name:"get_knowledge",arguments:{references:["missing"]}});
   const absent=await missing();assert.equal(absent.result.isError,true);assert.match(absent.result.content[0].text,/^# Error: NOT_FOUND/);
   assert.deepEqual(events.slice(5).map(e=>e[1]),["BEGIN","SELECT revision FROM collection_heads WHERE collection=?","ROLLBACK","close"]);
   const markdown="# Collection: fixture\nContexts: background\n\n## Section: login\n\nLogin café.\n\n## Context: background\n\nBackground.\n";
   const writeArgs={name:"write_knowledge",arguments:{operation:"create",markdown}};
   const forbidden=await send("tools/call",writeArgs);assert.equal(forbidden.result.isError,true);assert.match(forbidden.result.content[0].text,/^# Error: FORBIDDEN/);
   assert.equal(events.length,9);
   // A larger valid publication exceeds the request allowance after staging
   // writes, but before publication of the collection head.
   const large="# Collection: oversized\nContexts: background\n\n## Context: background\n\nBackground.\n"+Array.from({length:8},(_,i)=>"\n## Section: item-"+i+"\n\nUnique payload "+i+".\n").join("");
   const beforeExhaustion=events.length;
   const limited=await send("tools/call",{name:"write_knowledge",arguments:{operation:"create",markdown:large}},"writer");
   assert.equal(limited.result.isError,true);assert.match(limited.result.content[0].text,/^# Error: RESOURCE_LIMIT/);
   const limitedEvents=events.slice(beforeExhaustion);
   assert.equal(limitedEvents.length,25);
   assert.deepEqual(limitedEvents.slice(-2).map(e=>e[1]),["ROLLBACK","close"]);
   assert.ok(limitedEvents.some(e=>e[1].startsWith("INSERT INTO")));
   assert.ok(limitedEvents.every(e=>e[0]==="rw"));
   assert.ok(!limitedEvents.some(e=>e[1]==="COMMIT"));
   assert.deepEqual(publication.committed,{});
   assert.equal(sessions.size,0);
   const afterExhaustion=events.length;
   const written=await send("tools/call",writeArgs,"writer");
   assert.equal(written.result.isError,undefined,JSON.stringify(written));
   const revision=publication.committed.collection_heads[0][1];
   assert.ok(written.result.content[0].text.startsWith("# Written: fixture@"+revision+"\n"));
   assert.equal(publication.committed.section_context_pins.length,1);
   assert.equal(publication.committed.content.length,2);
   const readArgs={name:"get_knowledge",arguments:{references:["fixture"]}};
   const beforeRead=events.length;
   const forbiddenRead=await send("tools/call",readArgs,"writer");
   assert.equal(forbiddenRead.result.isError,true);assert.match(forbiddenRead.result.content[0].text,/^# Error: FORBIDDEN/);
   assert.equal(events.length,beforeRead);
   const read=await send("tools/call",readArgs);
   assert.equal(read.result.isError,undefined,JSON.stringify(read));
   assert.ok(read.result.content[0].text.startsWith("# Collection: fixture@"+revision+"\n"));
   assert.match(read.result.content[0].text,/Login café\./);assert.match(read.result.content[0].text,/Background\./);
   const finalCount=events.length;
   assert.ok(events.slice(afterExhaustion,beforeRead).every(e=>e[0]==="rw"));
   assert.ok(events.slice(beforeRead).every(e=>e[0]==="ro"));
   const exhausted=await missing();assert.equal(exhausted.result.isError,true);assert.match(exhausted.result.content[0].text,/^# Error: RESOURCE_LIMIT/);
   assert.equal(events.length,finalCount);
   revoked=true;assert.equal((await send("tools/list")).status,401);
   assert.equal(events.length,finalCount);assert.equal(sessions.size,0);assert.equal(keys,1);assert.equal(checks,11);assert.equal(unexpected,0);
   assert.ok(events.slice(0,9).every(e=>e[0]==="ro"));
   // These are scenario-specific request counts, not provider billing meters.
   assert.deepEqual(metrics.map(m=>[m.oauth,m.database]),[[0,0],[2,5],[1,0],[1,0],[1,4],[1,0],[1,limitedEvents.length],[1,events.slice(afterExhaustion,beforeRead).length],[1,0],[1,events.slice(beforeRead).length],[1,0],[1,0]]);
   for(const metric of metrics){
    assert.ok(metric.oauth+metric.database<=50,"Fixture operation exceeds conservative subrequest comparison threshold.");
    assert.ok(metric.mcpResponseBytes<=1048576);
    assert.ok(metric.providerResponseBytes<=1048576);
    assert.ok(metric.providerRequestBytes<=1048576);
   }
   return metrics;
  }
  const db=new TursoKnowledgeDatabase(new TursoSessionClient({url:"turso://db.example",authToken:rw,readOnlyAuthToken:ro}));
  await new KnowledgeSchema().verifyExisting(db);
  assert.deepEqual(events.map(e=>e[1]),["BEGIN","SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128","SELECT version FROM pmcp_schema LIMIT 2","COMMIT","close"]);
  assert.equal(sessions.size,0);
  events.length=0;
  assert.equal(await db.transaction(tx=>tx.execute("INSERT INTO collections VALUES (?)",["fixture"])),1);
  assert.deepEqual(events.map(e=>e[1]),["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","PRAGMA foreign_keys","INSERT INTO collections VALUES (?)","COMMIT","close"]);
  assert.equal(sessions.size,0);
  events.length=0;
  await assert.rejects(db.transaction(async tx=>{await tx.execute("INSERT INTO collections VALUES (?)",["fixture"]);throw Error("fixture rollback");}),/Database transaction unavailable/);
  assert.deepEqual(events.map(e=>e[1]),["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","PRAGMA foreign_keys","INSERT INTO collections VALUES (?)","ROLLBACK","close"]);
  assert.equal(sessions.size,0);
  failCommit=true;
  await assert.rejects(db.transaction(tx=>tx.execute("INSERT INTO collections VALUES (?)",["fixture"])),/publication outcome uncertain/);
  const count=events.length;
  await assert.rejects(db.transaction(async()=>{}),/Database transaction unavailable/);
  assert.equal(events.length,count);assert.equal(sessions.size,0);assert.equal(unexpected,0);
 }finally{globalThis.fetch=original;}
}
