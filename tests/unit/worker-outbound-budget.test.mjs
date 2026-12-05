import assert from "node:assert/strict";
import {test} from "node:test";
import {WorkerOutboundBudget} from "../../src/application/WorkerOutboundBudget.ts";
import {TursoSessionClient} from "../../src/storage/TursoSessionClient.ts";
import {TursoKnowledgeDatabase} from "../../src/storage/TursoKnowledgeDatabase.ts";
const token=a=>"e30."+Buffer.from(JSON.stringify({a,id:"fixture"})).toString("base64url")+".sig";
test("request-local outbound allowance isolates overlapping requests and fails outside context",async()=>{
 const budget=new WorkerOutboundBudget();
 assert.throws(()=>budget.reserve(1),/RESOURCE_LIMIT/);
 await Promise.all([1,2].map(async()=>{
  await budget.run(async()=>{budget.reserve(47);await Promise.resolve();assert.throws(()=>budget.reserve(1),/RESOURCE_LIMIT/);});
 }));
});
test("outbound exhaustion preserves rollback and close, permits later request",async()=>{
 const budget=new WorkerOutboundBudget(),calls=[];
 const client=new TursoSessionClient({url:"https://db.example",authToken:token("rw"),readOnlyAuthToken:token("ro")},5000,()=>{
  let active=false;
  return {get inTransaction(){return active;},async sequence(sql){calls.push(sql);if(sql.startsWith("BEGIN"))active=true;if(sql==="COMMIT"||sql==="ROLLBACK")active=false;},
   async execute(sql){calls.push(sql);return {rows:sql==="PRAGMA foreign_keys"?[{foreign_keys:1}]:[],rowsAffected:0};},async close(){calls.push("close");}};
 },budget);
 const db=new TursoKnowledgeDatabase(client);
 await budget.run(async()=>{await assert.rejects(db.transaction(async tx=>{for(let i=0;i<30;i++)await tx.query("SELECT 1");}),/RESOURCE_LIMIT/);});
 assert.equal(calls.filter(s=>s==="SELECT 1").length,20);
 assert.deepEqual(calls.slice(-2),["ROLLBACK","close"]);
 assert.ok(!calls.includes("COMMIT"));
 await budget.run(async()=>{budget.reserve(47);await assert.rejects(db.transaction(async()=>assert.fail("unexpected")),/RESOURCE_LIMIT/);});
 await budget.run(()=>db.transaction(async tx=>tx.query("SELECT 1"),undefined,"read"));
 assert.deepEqual(calls.slice(-3),["SELECT 1","COMMIT","close"]);
});
