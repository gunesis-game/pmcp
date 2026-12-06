// Dedicated, serial Node acceptance process only; never imported by the Worker.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Session} from "@tursodatabase/serverless";
import {TursoSessionClient} from "../src/storage/TursoSessionClient.ts";
import {TursoKnowledgeDatabase} from "../src/storage/TursoKnowledgeDatabase.ts";
import {BoundedKnowledgeDatabase} from "../src/storage/BoundedKnowledgeDatabase.ts";
import {DatabaseConsumptionBudget} from "../src/storage/DatabaseConsumptionBudget.ts";
import {KnowledgeSchema} from "../src/storage/KnowledgeSchema.ts";
import {KnowledgeFailure} from "../src/knowledge/KnowledgeFailure.ts";
import {testDatabaseHost} from "./cicd/test-database.mjs";

const originalFetch=globalThis.fetch;
let stage="configuration",fault=null,closing=null;
const signal=AbortSignal.timeout(120000);
const select="SELECT name FROM collections WHERE name=?";
const recovery=process.env.PMCP_RECOVERY_PROBE_ID;
const scope=process.env.PMCP_NETWORK_SCOPE;
const prefix=recovery??("network-acceptance-"+randomUUID());
const pre=prefix+"-pre",commit=prefix+"-commit";
const budget=new DatabaseConsumptionBudget({transactions:12,statements:128,returnedRows:128,affectedRows:8,bytes:65536});
try{
 const {TURSO_DATABASE_URL:url,TURSO_AUTH_TOKEN:authToken,TURSO_READ_ONLY_AUTH_TOKEN:readOnlyAuthToken}=process.env;
 assert.ok(url&&authToken&&readOnlyAuthToken);
 assert.ok(recovery!==undefined?scope===undefined:scope==="network-failure"||scope==="commit-loss","Explicit acceptance scope required.");
 if(recovery!==undefined)assert.match(recovery,/^network-acceptance-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 // Tests use only the release candidate database, never production (#24).
 assert.equal(TursoSessionClient.endpoint(url),"https://"+testDatabaseHost());
 const config={url,authToken,readOnlyAuthToken};
 const make=(factory)=>new BoundedKnowledgeDatabase(
  new TursoKnowledgeDatabase(new TursoSessionClient(config,5000,factory)),
  {statements:32,returnedRows:64,affectedRows:4,bytes:32768},budget);
 const independent=make();
 const inspect=async name=>independent.transaction(async tx=>{
  const rows=await tx.query(select,[name]);
  assert.ok(rows.length<=1);
  return rows.length;
 },signal,"read");
 const step=async(name,work)=>{stage=name;signal.throwIfAborted();await work();console.log("PASS: "+name);};
 const verifyWriter=async()=>make().transaction(async tx=>assert.equal((await tx.query("SELECT 1 AS ok"))[0]?.ok,1),signal,"write");
 if(recovery!==undefined){
  await step("recovery strict existing schema verification",async()=>new KnowledgeSchema().verifyExisting(independent,signal));
  console.log("Recovery probe identifier: "+prefix);
  let preCount,commitCount;
  await step("recovery pre-commit row inspection",async()=>{preCount=await inspect(pre);console.log("Pre-commit probe row count: "+preCount);});
  await step("recovery commit row inspection",async()=>{commitCount=await inspect(commit);console.log("Commit probe row count: "+commitCount);});
  await step("recovery fresh writer admission (no mutation)",verifyWriter);
  await step("recovery both probe rows absent",async()=>{assert.equal(preCount,0);assert.equal(commitCount,0);});
  console.log("Recovery inspection passed; no test rows modified. This does not prove remote session termination or live response-loss acceptance.");
 }else{
 const target=(kind)=>{
  const evidence={kind,attempts:0,responseReceived:false,rollback:"not attempted",close:"not attempted",closeRequests:0};
  let armed=false;
  const database=make(options=>{
   assert.equal(options.authToken,authToken);
   const session=new Session(options);
   const inject=async work=>{
    assert.equal(fault,null);
    fault=evidence;
    try{return await work();}finally{fault=null;}
   };
   return {
    get inTransaction(){return session.inTransaction;},
    async sequence(sql){
     if(sql==="COMMIT"&&kind==="commit"&&armed)return inject(()=>session.sequence(sql));
     if(sql==="ROLLBACK"){
      try{await session.sequence(sql);evidence.rollback="accepted";}
      catch(error){evidence.rollback="failed";throw error;}
      return;
     }
     return session.sequence(sql);
    },
    async execute(sql,args){
     if(sql===select&&kind==="pre"&&armed)return inject(()=>session.execute(sql,args));
     const result=await session.execute(sql,args);
     if(sql==="INSERT INTO collections(name) VALUES (?)")armed=true;
     return result;
    },
    async close(){
     closing=evidence;
     try{await session.close();evidence.close="returned";}
     catch(error){evidence.close="failed";throw error;}
     finally{closing=null;}
    }
   };
  });
  return {database,evidence};
 };
 // Only the targeted SDK operation loses its real HTTPS response. No synthetic
 // provider response, credential recording, retry or runtime transport change.
 globalThis.fetch=async(input,options)=>{
  if(closing)closing.closeRequests++;
  const active=fault;
  if(!active)return originalFetch(input,options);
  active.attempts++;
  if(active.attempts!==1)throw new TypeError("Acceptance retry blocked.");
  const response=await originalFetch(input,options);
  if(!response.ok){await response.body?.cancel();throw new TypeError("Acceptance upstream rejected.");}
  active.responseReceived=true;
  await response.body?.cancel();
  throw new TypeError("Acceptance response interrupted.");
 };
 await step("strict existing schema verification",async()=>{
  await new KnowledgeSchema().verifyExisting(independent,signal);
 });
 await step("unique probe names absent",async()=>{
  assert.equal(await inspect(pre),0);assert.equal(await inspect(commit),0);
 });
 console.log("Probe identifier (non-secret): "+prefix);
 if(scope==="network-failure"){
 await step("remote pre-commit response interruption",async()=>{
  const {database,evidence}=target("pre");
  await assert.rejects(database.transaction(async tx=>{
   assert.equal(await tx.execute("INSERT INTO collections(name) VALUES (?)",[pre],1),1);
   await tx.query(select,[pre]);
  },signal),{message:"Database transaction unavailable."});
  assert.equal(evidence.attempts,1);assert.equal(evidence.responseReceived,true);
  console.log("Pre-commit rollback: "+evidence.rollback+"; close: "+evidence.close+"; HTTP requests during close: "+evidence.closeRequests);
 });
 await step("independent pre-commit rollback visibility",async()=>assert.equal(await inspect(pre),0));
 await step("fresh writer admission after pre-commit response loss",verifyWriter);
 }else{
  await step("fresh writer admission before independent commit-loss test",verifyWriter);
 }
 await step("remote commit response interruption and adapter retirement",async()=>{
  const {database,evidence}=target("commit");
  await assert.rejects(database.transaction(async tx=>{
   assert.equal(await tx.execute("INSERT INTO collections(name) VALUES (?)",[commit],1),1);
  },signal),error=>error instanceof KnowledgeFailure&&error.code==="UNAVAILABLE"&&error.problem==="Database publication outcome uncertain; verify current knowledge before retrying.");
  assert.equal(evidence.attempts,1);assert.equal(evidence.responseReceived,true);
  console.log("Commit rollback: "+evidence.rollback+"; close: "+evidence.close+"; HTTP requests during close: "+evidence.closeRequests);
  await assert.rejects(database.transaction(()=>assert.fail("Retired adapter invoked work"),signal,"read"),{message:"Database transaction unavailable."});
 });
 await step("independent reconciliation and exact probe cleanup",async()=>{
  const present=await inspect(commit);
  console.log("Reconciled commit row count: "+present);
  if(present===1){
   await independent.transaction(async tx=>assert.equal(await tx.execute("DELETE FROM collections WHERE name=?",[commit],1),1),signal);
  }
  assert.equal(await inspect(commit),0);assert.equal(await inspect(pre),0);
  // An absent row resolves the outcome but does not prove the lost-success case.
  assert.equal(present,1,"Commit success before response loss not established.");
 });
 console.log(scope==="commit-loss"?"Independent commit-loss acceptance passed; no probe rows remain. Pre-commit cleanup remains a separate gate.":"Live response-loss acceptance passed; no probe rows remain.");
 }
}catch{
 console.error("Live response-loss acceptance failed at stage: "+stage+". Probe identifier: "+(recovery!==undefined&&!/^network-acceptance-[0-9a-f-]{36}$/.test(prefix)?"invalid":prefix)+". Do not automatically retry; inspect the exact probe rows and remote state.");
 process.exitCode=1;
}finally{globalThis.fetch=originalFetch;}
