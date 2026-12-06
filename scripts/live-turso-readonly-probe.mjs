import { Session } from "@tursodatabase/serverless";
import { testDatabaseHost } from "./cicd/test-database.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

let stage="configuration";
try{
 const url=process.env.TURSO_DATABASE_URL,authToken=process.env.TURSO_AUTH_TOKEN;
 const readToken=process.env.TURSO_READ_ONLY_AUTH_TOKEN;
 if(!url||!authToken||!readToken||readToken===authToken)throw new Error("Missing or non-distinct credentials.");
 const parsed=new URL(url);
 // Tests use only the release candidate database, never production (#24).
 if(parsed.hostname!==testDatabaseHost()||!["turso:","libsql:","https:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!["","/"].includes(parsed.pathname))throw new Error("Unexpected acceptance database.");
 // Decode locally for diagnostics only; these are not trusted claims.
 stage="credential format";
 const decode=token=>{
  if(token.length>16384||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))return null;
  try{
   const parts=token.split(".");
   if(parts.some(part=>Buffer.from(part,"base64url").toString("base64url")!==part))return null;
   const [header,payload]=parts.slice(0,2).map(part=>JSON.parse(Buffer.from(part,"base64url").toString("utf8")));
   if(!header||!payload||typeof header!=="object"||typeof payload!=="object"||Array.isArray(header)||Array.isArray(payload))return null;
   return {header,payload};
  }catch{return null;}
 };
 const full=decode(authToken),restricted=decode(readToken);
 console.log("Full-access JWT compact format: "+(full?"valid":"invalid"));
 console.log("Restricted JWT compact format: "+(restricted?"valid":"invalid"));
 assert.ok(full&&restricted);
 console.log("JWT algorithm matches: "+(full.header.alg===restricted.header.alg?"yes":"no"));
 console.log("JWT issuer matches: "+(JSON.stringify(full.payload.iss)===JSON.stringify(restricted.payload.iss)?"yes":"no"));
 console.log("JWT audience matches: "+(JSON.stringify(full.payload.aud)===JSON.stringify(restricted.payload.aud)?"yes":"no"));
 console.log("JWT subject matches: "+(JSON.stringify(full.payload.sub)===JSON.stringify(restricted.payload.sub)?"yes":"no"));
 console.log("Restricted JWT expiration: "+(restricted.payload.exp===undefined?"absent":typeof restricted.payload.exp!=="number"?"invalid":restricted.payload.exp<=Date.now()/1000?"expired":"future"));
 // Report only presence of fixed claim names, never claim values.
 for(const key of ["a","p","permissions","authorization","scope","id","gid","db","database","exp"]){
  console.log("JWT claim "+key+": "+(Object.hasOwn(full.payload,key)?"full present":"full absent")+", "+(Object.hasOwn(restricted.payload,key)?"restricted present":"restricted absent"));
 }
 // Known legacy libSQL authorization values are ro and rw. This is
 // diagnostic only, not a signature check or an assumption of cloud support.
 const classify=value=>value==="ro"?"read-only":value==="rw"?"read-write":"other";
 console.log("Full-access authorization claim: "+classify(full.payload.a));
 console.log("Restricted authorization claim: "+classify(restricted.payload.a));
 // Same scope (amended 2026-12-06, #24): one database (id) or one group (gid), never both.
 const scope=payload=>typeof payload.id==="string"&&payload.id&&payload.gid===undefined?"id:"+payload.id:typeof payload.gid==="string"&&payload.gid&&payload.id===undefined?"gid:"+payload.gid:undefined;
 console.log("Credential scope claims match: "+(scope(full.payload)&&scope(full.payload)===scope(restricted.payload)?"yes":"no"));
 stage="credential authorization claim";
 assert.equal(classify(full.payload.a),"read-write");
 assert.equal(classify(restricted.payload.a),"read-only");
 assert.ok(scope(full.payload));
 assert.equal(scope(full.payload),scope(restricted.payload));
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
    // Classify bounded response text without emitting it.
    const originalFetch=globalThis.fetch;
    globalThis.fetch=async(...args)=>{
     const response=await originalFetch(...args);
     const status=response.status;
     console.log("Restricted SDK HTTP status: "+([200,400,401,403,404,408,429,500,502,503,504].includes(status)?status:"other"));
     if(status===400){
      // Read at most 4096 bytes of a cloned error response, classify using
      // fixed labels only. Never log raw text, headers, URLs or token claims.
      try{
       const reader=response.clone().body?.getReader();
       if(reader){
        let size=0,body="";
        const decoder=new TextDecoder();
        try{
         while(size<4096){
          const {done,value}=await reader.read();
          if(done)break;
          const slice=value.subarray(0,4096-size);
          size+=slice.length;body+=decoder.decode(slice,{stream:true});
         }
         body+=decoder.decode();
         const categories=[["unsupported token",/unsupported.{0,80}(token|jwt|permission|auth)|(?:token|jwt|permission|auth).{0,80}not supported/i],["token format",/malformed|invalid.{0,40}(token|jwt)|decode.{0,40}(token|jwt)|invalid signature/i],["permission",/permission|read.only|authorization|forbidden|not authorized/i],["database scope",/database.{0,60}(mismatch|not found|invalid)|scope|audience/i],["protocol",/pipeline|baton|protocol|invalid request/i],["expiration",/expired|expiration/i]];
         let matched=false;
         for(const [label,pattern] of categories)if(pattern.test(body)){matched=true;console.log("Restricted HTTP body category: "+label);}
         if(!matched)console.log("Restricted HTTP body category: unclassified");
        }finally{void reader.cancel().catch(()=>{});}
       }
      }catch{console.log("Restricted HTTP body category: unavailable");}
     }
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
    try{
    const visible=await session.execute("SELECT name FROM sqlite_schema WHERE name=?",[table]);
    console.log("Restricted DDL visible inside transaction: "+(visible.rows.length===1?"yes":"no"));
    // Only touch the uniquely named probe table created in this transaction.
    // Never commit and never use a real knowledge table for this diagnostic.
    if(visible.rows.length===1&&session.inTransaction){
     try{
      const result=await session.execute("INSERT INTO "+table+" (id) VALUES (?)",[1]);
      const rows=await session.execute("SELECT id FROM "+table+" WHERE id=?",[1]);
      console.log("Restricted DML result: "+(result.rowsAffected===1&&rows.rows.length===1&&rows.rows[0]?.id===1?"write visible":"unexpected result"));
     }catch{console.log("Restricted DML result: rejected or unverified");}
    }
    }catch{console.log("Restricted DDL visibility: unverified");}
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
