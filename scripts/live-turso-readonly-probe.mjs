import { Session } from "@tursodatabase/serverless";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

let stage="configuration";
try{
 const url=process.env.TURSO_DATABASE_URL,authToken=process.env.TURSO_AUTH_TOKEN;
 if(!url||!authToken)throw new Error("Missing configuration.");
 const parsed=new URL(url);
 if(parsed.hostname!=="pmcp-marchuanv.aws-eu-west-1.turso.io"||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 // The hosted engine accepts READONLY but rejects query_only. Verify actual
 // write denial against a positive control before changing the production guard.
 const options={url,authToken,defaultQueryTimeout:5000};
 const table="pmcp_acceptance_"+randomUUID().replaceAll("-","");
 const ddl="CREATE TABLE "+table+" (id INTEGER PRIMARY KEY) STRICT";
 const absent=async()=>{
  const session=new Session(options);
  try{
   const result=await session.execute("SELECT name FROM sqlite_schema WHERE name=?",[table]);
   assert.equal(result.rows.length,0);
  }finally{await session.close();}
 };
 const check=async(name,work)=>{
  stage=name;await work();console.log("PASS: "+name);
 };
 await check("probe identity absent before testing",absent);
 await check("native write transaction positive control and rollback",async()=>{
  const session=new Session(options);
  try{
   await session.sequence("PRAGMA foreign_keys=ON");
   await session.sequence("BEGIN IMMEDIATE");
   assert.equal(session.inTransaction,true);
   await session.execute(ddl,[]);
   assert.equal(session.inTransaction,true);
   assert.equal((await session.execute("SELECT name FROM sqlite_schema WHERE name=?",[table])).rows.length,1);
   await session.sequence("ROLLBACK");
   assert.equal(session.inTransaction,false);
  }finally{
   try{if(session.inTransaction)await session.sequence("ROLLBACK");}
   finally{await session.close();}
  }
 });
 await check("positive control rollback visibility",absent);
 let probeFailure;
 try{
  const session=new Session(options);
  try{
   await check("READONLY foreign keys enable",()=>session.sequence("PRAGMA foreign_keys=ON"));
   await check("READONLY begin and active state",async()=>{
    await session.sequence("BEGIN TRANSACTION READONLY");
    assert.equal(session.inTransaction,true);
   });
   await check("READONLY SELECT",async()=>{
    assert.equal((await session.execute("SELECT 1 AS ok",[])).rows[0]?.ok,1);
   });
   stage="READONLY write dispatch";
   let denied=false;
   try{
    await session.execute(ddl,[]);
    console.log("FAIL: READONLY accepted the valid write");
   }catch(error){
    const code=typeof error?.code==="string"?error.code:"";
    const message=typeof error?.message==="string"?error.message:"";
    denied=code==="SQLITE_READONLY"||/^SQLITE_READONLY_[A-Z_]+$/.test(code)||/read[- ]?only|readonly|write transaction required|cannot write in a read transaction/i.test(message);
    console.log("Write rejection classification: "+(denied?"read-only":"unclassified"));
   }
   assert.equal(denied,true,"Expected explicit read-only rejection.");
   console.log("PASS: explicit READONLY write denial");
  }finally{
   try{
    if(session.inTransaction){
     await session.sequence("ROLLBACK");
     assert.equal(session.inTransaction,false);
     console.log("PASS: READONLY probe rollback");
    }else console.log("READONLY probe session no longer reports an active transaction");
   }finally{await session.close();}
  }
 }catch{probeFailure=stage;console.log("FAIL: "+probeFailure);}
 // Always inspect durable state in a separate session, including after a
 // rejected assertion or write that unexpectedly succeeded. Never commit.
 await check("read-only probe left no durable object",absent);
 if(probeFailure){stage=probeFailure;throw new Error("READONLY verification failed.");}
 // Keep this run diagnostic-only. The production guard remains unchanged
 // until the provider's denial has been observed in a completed workflow.
 console.log("READONLY enforcement probe passed; production adapter update required.");
 }catch{
 console.error("Live database acceptance failed at stage: "+stage+". No automatic retry. Verify database state before retrying.");
 process.exitCode=1;
}
