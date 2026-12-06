import { Session } from "@tursodatabase/serverless";
import { testDatabaseHost } from "./cicd/test-database.mjs";
import assert from "node:assert/strict";
import { SchemaSql } from "../src/storage/SchemaSql.ts";
import { KnowledgeSchema } from "../src/storage/KnowledgeSchema.ts";
import { TursoSessionClient } from "../src/storage/TursoSessionClient.ts";
import { TursoKnowledgeDatabase } from "../src/storage/TursoKnowledgeDatabase.ts";
import { KnowledgeFailure } from "../src/knowledge/KnowledgeFailure.ts";
import { BoundedKnowledgeDatabase } from "../src/storage/BoundedKnowledgeDatabase.ts";
import { DatabaseConsumptionBudget } from "../src/storage/DatabaseConsumptionBudget.ts";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

let stage="configuration";
try{
 const url=process.env.TURSO_DATABASE_URL,authToken=process.env.TURSO_AUTH_TOKEN;
 const readOnlyAuthToken=process.env.TURSO_READ_ONLY_AUTH_TOKEN;
 if(!url||!authToken||!readOnlyAuthToken)throw new Error("Missing configuration.");
 const parsed=new URL(url);
 // Tests use only the release candidate database, never production (#24).
 if(parsed.hostname!==testDatabaseHost()||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 const database=new TursoKnowledgeDatabase(new TursoSessionClient({url,authToken,readOnlyAuthToken}));
 const signal=AbortSignal.timeout(60000);
 const step=async(name,work)=>{
  stage=name;signal.throwIfAborted();await work();console.log("PASS: "+name);
 };
 await step("read-only session connectivity",async()=>{
  await database.transaction(async tx=>{
   assert.equal((await tx.query("SELECT 1 AS ok"))[0]?.ok,1);
  },signal,"read");
 });
 // Report only fixed operation labels and numeric catalog facts, never provider
 // errors, SQL text, credentials, or existing database object names.
 const bundled=new Map(readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8")
  .replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean)
  .map(sql=>[ /^CREATE (?:TABLE|INDEX) ([a-z_][a-z0-9_]*)/.exec(sql)[1],sql]));
 // Diagnostic only: compare formatting without changing the strict schema gate.
 const verifySchema=async()=>{
  let operation="acquire write transaction / verify foreign keys",ordinal=0;
  const diagnosticDatabase={
   transaction:(work,abort,mode)=>database.transaction(async tx=>{
    operation="schema validation";
    const result=await work({
     query:async(sql,args)=>{
      operation=sql==="SELECT version FROM pmcp_schema LIMIT 2"?"read schema version":"read schema catalog";
      const rows=await tx.query(sql,args);
      if(sql==="SELECT version FROM pmcp_schema LIMIT 2"){
       const version=rows[0]?.version;
       console.log("Schema version: "+(version===0||version===1?version:"unexpected"));
      }else {
       console.log("Schema catalog object count: "+rows.length);
       for(const row of rows){
        const type=["table","index","view","trigger"].includes(row.type)?row.type:"other";
        const name=typeof row.name==="string"?row.name:"";
        const identity=["sqlite_sequence","sqlite_stat1","sqlite_stat4","sqlite_schema","sqlite_master","turso_sync_metadata","__turso_internal_mvcc_meta"].includes(name)?name:
         name.startsWith("sqlite_")?"other SQLite-reserved object":name.startsWith("turso_")?"other Turso-prefixed object":"unrecognized object";
        console.log("Catalog classification: "+type+" / "+identity+" / SQL "+(row.sql===null?"absent":"present"));
        if(bundled.has(name)){
         const expected=bundled.get(name),actual=row.sql;
         const classification=actual===expected?"exact":typeof actual!=="string"?"missing SQL":
          JSON.stringify(SchemaSql.tokens(actual))===JSON.stringify(SchemaSql.tokens(expected))?"whitespace or punctuation spacing":
          "other definition difference";
         console.log("Bundled catalog comparison: "+name+" / "+classification);
        }
       }
       if(rows.length>1){
        for(const name of bundled.keys())if(!rows.some(row=>row.name===name))console.log("Bundled catalog missing: "+name);
       }
       // Preserve the original strict validation in KnowledgeSchema.
       {
       }
      }
      operation="validate "+operation;
      return rows;
     },
     execute:async(sql,args)=>{
      operation=sql==="INSERT INTO pmcp_schema(version) VALUES (1)"?"set schema version":"create bundled schema object "+(++ordinal);
      const result=await tx.execute(sql,args);
      operation="completed "+operation;
      return result;
     }
    });
    operation="commit schema transaction";
    return result;
   },abort,mode)
  };
  try{await new KnowledgeSchema().initialize(diagnosticDatabase,signal);}
  catch(error){
   console.error("Schema acceptance operation: "+operation);
   try{
    await database.transaction(async tx=>{
     const rows=await tx.query("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128");
     console.log("Post-failure catalog object count: "+rows.length);
     console.log("Post-failure bundled objects: "+rows.filter(row=>bundled.has(row.name)).length);
    },signal,"read");
   }catch{console.log("Post-failure catalog verification unavailable");}
   throw error;
  }
 };
 await step("strict schema initialization or verification",verifySchema);
 await step("repeat schema verification",verifySchema);
 await step("restricted credential rejects DML",async()=>{
  const session=new Session({url,authToken:readOnlyAuthToken,defaultQueryTimeout:5000});
  const name="acceptance-"+randomUUID();
  let denied=false;
  try{
   await session.sequence("BEGIN");
   assert.equal(session.inTransaction,true);
   assert.equal((await session.execute("SELECT name FROM collections WHERE name=?",[name])).rows.length,0);
   try{await session.execute("INSERT INTO collections(name) VALUES (?)",[name]);}
   catch(error){
    denied=/^SQLITE_READONLY(?:_|$)/.test(error?.code??"")||["SQLITE_AUTH","SQLITE_PERM","FORBIDDEN","AUTHORIZATION_FAILED"].includes(error?.code)||/read[- ]?only|readonly|not authorized|unauthorized|forbidden|permission denied/i.test(error?.message??"");
   }
   assert.equal(denied,true);
  }finally{
   try{if(session.inTransaction)await session.sequence("ROLLBACK");}
   finally{await session.close();}
  }
  await database.transaction(async tx=>assert.equal((await tx.query("SELECT name FROM collections WHERE name=?",[name])).length,0),signal,"read");
 });
 const bounded=new BoundedKnowledgeDatabase(database,{statements:32,returnedRows:64,affectedRows:16,bytes:16384},new DatabaseConsumptionBudget({transactions:8,statements:64,returnedRows:128,affectedRows:32,bytes:32768}));
 const prefix="acceptance-"+randomUUID();
 const rollback=new KnowledgeFailure("VALIDATION_FAILED","Acceptance rollback.");
 await step("transactional multi-row writes and confirmed rollback",async()=>{
  await assert.rejects(bounded.transaction(async tx=>{
   assert.equal(await tx.execute("INSERT INTO collections(name) VALUES (?),(?)",[prefix+"-a",prefix+"-b"],2),2);
   const rows=await tx.query("SELECT name FROM collections WHERE name IN (?,?) ORDER BY name",[prefix+"-a",prefix+"-b"]);
   assert.deepEqual(rows.map(row=>row.name),[prefix+"-a",prefix+"-b"]);
   throw rollback;
  },signal),error=>error===rollback);
 });
 await step("rollback visibility and subsequent read-only session",async()=>{
  await bounded.transaction(async tx=>{
   assert.equal((await tx.query("SELECT name FROM collections WHERE name IN (?,?)",[prefix+"-a",prefix+"-b"])).length,0);
  },signal,"read");
 });
 await step("pre-dispatch write budget and rollback",async()=>{
  await assert.rejects(bounded.transaction(tx=>tx.execute("INSERT INTO collections(name) VALUES (?)",[prefix+"-c"],17),signal),error=>error instanceof KnowledgeFailure&&error.code==="RESOURCE_LIMIT");
  await bounded.transaction(async tx=>{
   assert.equal((await tx.query("SELECT name FROM collections WHERE name=?",[prefix+"-c"])).length,0);
  },signal,"read");
 });
 console.log("Live database acceptance passed.");
}catch{
 console.error("Live database acceptance failed at stage: "+stage+". No automatic retry. Verify database state before retrying.");
 process.exitCode=1;
}
