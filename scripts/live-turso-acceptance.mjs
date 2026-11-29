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
 if(!url||!authToken)throw new Error("Missing configuration.");
 const parsed=new URL(url);
 if(parsed.hostname!=="pmcp-marchuanv.aws-eu-west-1.turso.io"||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 // Probe the native session separately, using only read-only SQL and connection-local settings.
 // Never print SDK error text, SQL results, URLs or tokens.
 const probe=new Session({url,authToken,defaultQueryTimeout:5000});
 try{
  stage="native SELECT connectivity";
  assert.equal((await probe.execute("SELECT 1 AS ok",[])).rows[0]?.ok,1);
  console.log("PASS: "+stage);
  stage="native foreign_keys enable";
  await probe.sequence("PRAGMA foreign_keys=ON");
  console.log("PASS: "+stage);
  stage="native foreign_keys verification";
  assert.equal((await probe.execute("PRAGMA foreign_keys",[])).rows[0]?.foreign_keys,1);
  console.log("PASS: "+stage);
  stage="native query_only enable";
  try{await probe.sequence("PRAGMA query_only=1");}
  catch(error){
   const code=typeof error?.code==="string"?error.code:"";
   const known=["SQLITE_ERROR","SQLITE_AUTH","SQLITE_PERM","SQLITE_READONLY","SQLITE_MISUSE","SQLITE_BUSY","SQLITE_PROTOCOL","SQLITE_INTERRUPT","SQLITE_NOTADB","SQLITE_IOERR","SQLITE_DENY","SQLITE_UNKNOWN","SQLITE_PARSE","SQLITE_CONSTRAINT","SQLITE_INTERNAL","SQLITE_NOTFOUND","SQLITE_ABORT","SQLITE_CANTOPEN","SQLITE_SCHEMA","SQLITE_RANGE","SQLITE_MISMATCH","SQLITE_CORRUPT","SQLITE_FULL","SQLITE_LOCKED","SQLITE_NOMEM","SQLITE_TOOBIG","SQLITE_FORMAT","SQLITE_EMPTY","SQLITE_NOTICE","SQLITE_WARNING","SQLITE_ERROR_MISSING_COLLSEQ","SQLITE_READONLY_DBMOVED"];
   console.log("Provider classification: "+(known.includes(code)?code:"unclassified"));
   // Match fixed categories without emitting any provider-controlled text.
   const message=typeof error?.message==="string"?error.message:"";
   for(const [label,pattern] of [["unsupported",/not supported|unsupported|not implemented|unknown pragma/i],["authorization",/not authorized|unauthorized|forbidden|not allowed|permission denied/i],["syntax",/syntax error|parse error|near .*syntax/i]])if(pattern.test(message))console.log("Provider diagnostic category: "+label);
   // The remote SDK documentation describes this alternative. Probe only;
   // never bypass the production guard or proceed to schema initialization.
   const alternate=new Session({url,authToken,defaultQueryTimeout:5000});
   try{
    await alternate.sequence("PRAGMA foreign_keys=ON");
    await alternate.sequence("BEGIN TRANSACTION READONLY");
    assert.equal(alternate.inTransaction,true);
    assert.equal((await alternate.execute("SELECT 1 AS ok",[])).rows[0]?.ok,1);
    await alternate.sequence("ROLLBACK");
    assert.equal(alternate.inTransaction,false);
    console.log("PASS: documented remote READONLY transaction acquisition and rollback; write denial not yet verified");
   }catch(alternateError){
    const alternateCode=typeof alternateError?.code==="string"?alternateError.code:"";
    console.log("FAIL: documented remote READONLY transaction probe ("+(known.includes(alternateCode)?alternateCode:"unclassified")+")");
    const alternateMessage=typeof alternateError?.message==="string"?alternateError.message:"";
    for(const [label,pattern] of [["unsupported",/not supported|unsupported|not implemented/i],["authorization",/not authorized|unauthorized|forbidden|not allowed|permission denied/i],["syntax",/syntax error|parse error|near .*syntax/i]])if(pattern.test(alternateMessage))console.log("Alternate diagnostic category: "+label);
   }finally{await alternate.close();}
   throw new Error("Read-only guard requires verification.");
  }
  console.log("PASS: "+stage);
  stage="native query_only verification";
  assert.equal((await probe.execute("PRAGMA query_only",[])).rows[0]?.query_only,1);
  console.log("PASS: "+stage);
  stage="native read transaction begin";
  await probe.sequence("BEGIN");
  assert.equal(probe.inTransaction,true);
  console.log("PASS: "+stage);
  stage="native catalog version";
  assert.ok([0,1].includes((await probe.execute("PRAGMA user_version",[])).rows[0]?.user_version));
  console.log("PASS: "+stage);
  stage="native read transaction commit";
  await probe.sequence("COMMIT");
  assert.equal(probe.inTransaction,false);
  console.log("PASS: "+stage);
 }finally{
  // Closing this read-only probe never intentionally publishes data.
  await probe.close();
 }
 const database=new TursoKnowledgeDatabase(new TursoSessionClient({url,authToken}));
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
 await step("strict schema initialization or verification",()=>new KnowledgeSchema().initialize(database,signal));
 await step("repeat schema verification",()=>new KnowledgeSchema().initialize(database,signal));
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
