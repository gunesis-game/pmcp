// Local-only simulated Turso HTTP provider. The actual pinned Session SDK
// owns serialization, cursor decoding, transaction state and baton handling.
import assert from "node:assert/strict";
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
export async function tursoAcceptance(){
 const original=globalThis.fetch;
 const sessions=new Map(),events=[];
 let serial=0,unexpected=0,failCommit=false;
 const ok=(type,extra={})=>({type:"ok",response:{type,...extra}});
 globalThis.fetch=async(url,options)=>{
  try{
   const target=new URL(String(url));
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
      case "BEGIN":assert.equal(role,"ro");assert.equal(session.active,false);session.active=true;break;
      case "BEGIN IMMEDIATE":assert.equal(role,"rw");assert.ok(session.fk);assert.equal(session.active,false);session.active=true;break;
      case "COMMIT":
       assert.ok(session.active);session.active=false;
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
    case "PRAGMA foreign_keys":assert.equal(role,"rw");columns=["foreign_keys"];data=[[Number(session.fk)]];break;
    case "INSERT INTO collections VALUES (?)":
     assert.equal(role,"rw");assert.deepEqual(stmt.args,[{type:"text",value:"fixture"}]);columns=[];data=[];affected=1;break;
    default:assert.fail("Unexpected SQL: "+stmt.sql);
   }
   const entries=[{baton,base_url:null},{type:"step_begin",step:0,cols:columns.map(name=>({name,decltype:""}))},...data.map(row=>({type:"row",row:row.map(value)})),{type:"step_end",step:0,affected_row_count:affected}];
   return new Response(entries.map(entry=>JSON.stringify(entry)).join("\n")+"\n",{headers:{"Content-Type":"application/x-ndjson"}});
  }catch(error){unexpected++;throw error;}
 };
 try{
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
