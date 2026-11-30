import { Session } from "@tursodatabase/serverless";
import assert from "node:assert/strict";
import { KnowledgeSchema } from "../src/storage/KnowledgeSchema.ts";
import { TursoSessionClient } from "../src/storage/TursoSessionClient.ts";
import { TursoKnowledgeDatabase } from "../src/storage/TursoKnowledgeDatabase.ts";
import { KnowledgeFailure } from "../src/knowledge/KnowledgeFailure.ts";
import { BoundedKnowledgeDatabase } from "../src/storage/BoundedKnowledgeDatabase.ts";
import { DatabaseConsumptionBudget } from "../src/storage/DatabaseConsumptionBudget.ts";
import { randomUUID } from "node:crypto";

let stage="configuration";
try{
 const url=process.env.TURSO_DATABASE_URL,authToken=process.env.TURSO_AUTH_TOKEN;
 const readOnlyAuthToken=process.env.TURSO_READ_ONLY_AUTH_TOKEN;
 if(!url||!authToken||!readOnlyAuthToken)throw new Error("Missing configuration.");
 const parsed=new URL(url);
 if(parsed.hostname!=="pmcp-marchuanv.aws-eu-west-1.turso.io"||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 const database=new TursoKnowledgeDatabase(new TursoSessionClient({url,authToken,readOnlyAuthToken}));
 const signal=AbortSignal.timeout(60000);
 const step=async(name,work)=>{
  stage=name;signal.throwIfAborted();await work();console.log("PASS: "+name);
 };
 await step("read-only session and empty-or-versioned catalog",async()=>{
  await database.transaction(async tx=>{
   const rows=await tx.query("PRAGMA user_version");
   assert.equal(rows.length,1);
   assert.ok([0,1].includes(rows[0].user_version));
  },signal,"read");
 });
 await step("native transactional schema version probe",async()=>{
  const session=new Session({url,authToken,defaultQueryTimeout:5000});
  let version,accepted=false;
  try{
   await session.sequence("PRAGMA foreign_keys=ON");
   await session.sequence("BEGIN IMMEDIATE");
   assert.equal(session.inTransaction,true);
   version=(await session.execute("PRAGMA user_version",[])).rows[0]?.user_version;
   assert.ok(version===0||version===1);
   console.log("Version probe initial version: "+version);
   try{
    await session.execute("PRAGMA user_version="+version,[]);
    accepted=true;
    console.log("Version probe assignment accepted");
   }catch(error){
    const code=error?.code;
    const message=typeof error?.message==="string"?error.message:"";
    const category=/mvcc|multi.version/i.test(message)?"MVCC restriction":
     /not supported|unsupported|not implemented/i.test(message)?"unsupported operation":
     /transaction/i.test(message)?"transaction restriction":
     /read.only|permission|authoriz/i.test(message)?"authorization restriction":"unclassified";
    console.log("Version probe error: "+(["SQLITE_ERROR","SQLITE_BUSY","SQLITE_READONLY","SQLITE_AUTH","SQLITE_MISUSE","SQLITE_IOERR","SQLITE_LOCKED"].includes(code)?code:"other code")+" / "+category);
   }
   console.log("Version probe transaction active: "+(session.inTransaction===true));
   assert.equal(session.inTransaction,true);
   assert.equal((await session.execute("PRAGMA user_version",[])).rows[0]?.user_version,version);
  }finally{
   try{
    if(session.inTransaction){
     await session.sequence("ROLLBACK");
     assert.equal(session.inTransaction,false);
     console.log("Version probe rollback confirmed");
    }
   }finally{await session.close();}
  }
  await database.transaction(async tx=>{
   assert.equal((await tx.query("PRAGMA user_version"))[0]?.user_version,version);
  },signal,"read");
  assert.equal(accepted,true,"Transactional version assignment rejected.");
 });
 // Report only fixed operation labels and numeric catalog facts, never provider
 // errors, SQL text, credentials, or existing database object names.
 const verifySchema=async()=>{
  let operation="acquire write transaction / verify foreign keys",ordinal=0;
  const diagnosticDatabase={
   transaction:(work,abort,mode)=>database.transaction(async tx=>{
    operation="schema validation";
    const result=await work({
     query:async(sql,args)=>{
      operation=sql==="PRAGMA user_version"?"read schema version":"read schema catalog";
      const rows=await tx.query(sql,args);
      if(sql==="PRAGMA user_version"){
       const version=rows[0]?.user_version;
       console.log("Schema version: "+(version===0||version===1?version:"unexpected"));
      }else {
       console.log("Schema catalog object count: "+rows.length);
       for(const row of rows){
        const type=["table","index","view","trigger"].includes(row.type)?row.type:"other";
        const name=typeof row.name==="string"?row.name:"";
        const identity=["sqlite_sequence","sqlite_stat1","sqlite_stat4","sqlite_schema","sqlite_master","turso_sync_metadata","__turso_internal_mvcc_meta"].includes(name)?name:
         name.startsWith("sqlite_")?"other SQLite-reserved object":name.startsWith("turso_")?"other Turso-prefixed object":"unrecognized object";
        console.log("Catalog classification: "+type+" / "+identity+" / SQL "+(row.sql===null?"absent":"present"));
       }
      }
      operation="validate "+operation;
      return rows;
     },
     execute:async(sql,args)=>{
      operation=sql==="PRAGMA user_version=1"?"set schema version":"create bundled schema object "+(++ordinal);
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
  catch(error){console.error("Schema acceptance operation: "+operation);throw error;}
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
