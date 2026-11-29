import { Session } from "@tursodatabase/serverless";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

let stage="configuration";
try{
 const url=process.env.TURSO_DATABASE_URL,authToken=process.env.TURSO_AUTH_TOKEN;
 const readToken=process.env.TURSO_READ_ONLY_AUTH_TOKEN;
 if(!url||!authToken||!readToken||readToken===authToken)throw new Error("Missing or non-distinct credentials.");
 const parsed=new URL(url);
 if(parsed.hostname!=="pmcp-marchuanv.aws-eu-west-1.turso.io"||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 // Test provider authorization independently of transaction mode.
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
  const session=new Session({...options,authToken:readToken});
  try{
   await check("restricted token standalone SELECT",async()=>{
    // Observe only allowlisted status codes for the SDK's own HTTPS request.
    // Do not inspect headers, bodies, URLs, or log exception text.
    const originalFetch=globalThis.fetch;
    globalThis.fetch=async(...args)=>{
     const response=await originalFetch(...args);
     const status=response.status;
     console.log("Restricted SDK HTTP status: "+([200,400,401,403,404,408,429,500,502,503,504].includes(status)?status:"other"));
     return response;
    };
    try{
     let result;
     try{result=await session.execute("SELECT 1 AS ok",[]);}
     catch(error){
      const known=["BLOCKED","SQL_PARSE_ERROR","SQL_INPUT_ERROR","SQLITE_AUTH","SQLITE_PERM","SQLITE_READONLY","SQLITE_BUSY","SQLITE_UNKNOWN","SQLITE_ERROR"];
      console.log("Restricted SDK error code: "+(known.includes(error?.code)?error.code:"unclassified"));
      const message=typeof error?.message==="string"?error.message:"";
      for(const [label,pattern] of [["authentication",/invalid token|authentication|unauthorized|jwt|signature/i],["authorization",/forbidden|not authorized|permission denied|read.only|blocked/i],["transport",/fetch failed|network|timeout|timed out/i]])if(pattern.test(message))console.log("Restricted SDK error category: "+label);
      throw error;
     }
     console.log("Restricted SDK SELECT returned: "+(result.rows.length===1&&result.rows[0]?.ok===1?"expected result":"unexpected result"));
     assert.equal(result.rows[0]?.ok,1);
    }finally{globalThis.fetch=originalFetch;}
   });
   // Observe the setting without attempting to modify connection state. The
   // write credential still enables and verifies foreign keys in production.
   // A denied PRAGMA assignment must not mask the authorization probe.
   stage="restricted token foreign keys observation";
   try{
    const result=await session.execute("PRAGMA foreign_keys",[]);
    console.log("Restricted foreign keys: "+(result.rows.length===1&&result.rows[0]?.foreign_keys===1?"enabled":result.rows.length===1&&result.rows[0]?.foreign_keys===0?"disabled":"unverified"));
   }catch{
    console.log("Restricted foreign keys: query rejected");
   }
   await check("restricted token begin and active state",async()=>{
    await session.sequence("BEGIN");
    assert.equal(session.inTransaction,true);
   });
   await check("restricted token SELECT",async()=>{
    assert.equal((await session.execute("SELECT 1 AS ok",[])).rows[0]?.ok,1);
   });
   stage="restricted token write dispatch";
   let denied=false;
   try{
    await session.execute(ddl,[]);
    console.log("FAIL: restricted token accepted the valid write");
   }catch(error){
    const code=typeof error?.code==="string"?error.code:"";
    const message=typeof error?.message==="string"?error.message:"";
    denied=code==="SQLITE_READONLY"||/^SQLITE_READONLY_[A-Z_]+$/.test(code)||["SQLITE_AUTH","SQLITE_PERM","AUTHORIZATION_FAILED","FORBIDDEN"].includes(code)||/read[- ]?only|readonly|write transaction required|cannot write in a read transaction|not authorized|unauthorized|forbidden|permission denied|write access denied|write operations? (?:are )?not allowed/i.test(message);
    console.log("Write rejection classification: "+(denied?"read-only":"unclassified"));
   }
   assert.equal(denied,true,"Expected explicit read-only rejection.");
   console.log("PASS: explicit restricted token write denial");
  }finally{
   try{
    if(session.inTransaction){
     await session.sequence("ROLLBACK");
     assert.equal(session.inTransaction,false);
     console.log("PASS: restricted token probe rollback");
    }else console.log("restricted token probe session no longer reports an active transaction");
   }finally{await session.close();}
  }
 }catch{probeFailure=stage;console.log("FAIL: "+probeFailure);}
 // Always inspect durable state in a separate session, including after a
 // rejected assertion or write that unexpectedly succeeded. Never commit.
 await check("read-only probe left no durable object",absent);
 if(probeFailure){stage=probeFailure;throw new Error("restricted token verification failed.");}
 // Keep this run diagnostic-only. The production guard remains unchanged
 // until the provider's denial has been observed in a completed workflow.
 console.log("restricted token enforcement probe passed; production adapter update required.");
 }catch{
 console.error("Live database acceptance failed at stage: "+stage+". No automatic retry. Verify database state before retrying.");
 process.exitCode=1;
}
