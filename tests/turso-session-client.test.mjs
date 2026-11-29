import assert from "node:assert/strict";
import {test} from "node:test";
import {TursoSessionClient} from "../src/storage/TursoSessionClient.ts";
import {TursoKnowledgeDatabase} from "../src/storage/TursoKnowledgeDatabase.ts";

function fake({readOnly=1,lose=false}={}){
 const calls=[];
 const client=new TursoSessionClient({url:"https://pmcp.example",authToken:"test"},5000,options=>{
  assert.equal(options.defaultQueryTimeout,5000);
  let active=false;
  return {
   get inTransaction(){return active;},
   async sequence(sql){calls.push(sql);if(sql.startsWith("BEGIN"))active=true;else if(sql==="COMMIT"||sql==="ROLLBACK")active=false;},
   async execute(sql,args){calls.push([sql,args]);if(lose&&sql==="SELECT 1")active=false;return {rows:sql==="PRAGMA foreign_keys"?[{foreign_keys:1}]:sql==="PRAGMA query_only"?[{query_only:readOnly}]:[],rowsAffected:0};},
   async close(){calls.push("close");}
  };
 });
 return {calls,database:new TursoKnowledgeDatabase(client)};
}

test("native session adapter binds parameters and verifies read-only enforcement",async()=>{
 const {calls,database}=fake();
 await database.transaction(tx=>tx.query("SELECT ?",["value"]),undefined,"read");
 assert.deepEqual(calls,["PRAGMA foreign_keys=ON","PRAGMA query_only=ON",["PRAGMA query_only",[]],"BEGIN",["PRAGMA foreign_keys",[]],["SELECT ?",["value"]],"COMMIT","close"]);
});

test("native session refuses unverified read-only mode and retires on lost transaction",async()=>{
 const read=fake({readOnly:0});
 await assert.rejects(read.database.transaction(async()=>true,undefined,"read"),/unavailable/);
 assert.ok(!read.calls.includes("BEGIN"));
 const lost=fake({lose:true});
 await assert.rejects(lost.database.transaction(tx=>tx.query("SELECT 1")),/unavailable/);
 assert.ok(!lost.calls.includes("COMMIT"));
 await assert.rejects(lost.database.transaction(async()=>true),/unavailable/);
});

test("stalled SDK cleanup retires database adapter without changing a confirmed commit",async()=>{
 let opened=0,commits=0,release;
 const blocked=new Promise(resolve=>{release=resolve;});
 const client=new TursoSessionClient({url:"https://pmcp.example",authToken:"test"},20,()=>{
  opened++;
  let active=false;
  return {
   get inTransaction(){return active;},
   async sequence(sql){if(sql.startsWith("BEGIN"))active=true;if(sql==="COMMIT"){commits++;active=false;}},
   async execute(){return {rows:[{foreign_keys:1}],rowsAffected:0};},
   async close(){await blocked;throw new Error("late private cleanup error");}
  };
 });
 const database=new TursoKnowledgeDatabase(client);
 try{
  assert.equal(await database.transaction(async()=>42),42);
  assert.equal(commits,1);
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  assert.equal(opened,1);
 }finally{release();}
});

test("failed acquisition with stalled cleanup cannot admit another remote transaction",async()=>{
 let opened=0,release;
 const blocked=new Promise(resolve=>{release=resolve;});
 const client=new TursoSessionClient({url:"https://pmcp.example",authToken:"test"},20,()=>{
  opened++;
  return {inTransaction:false,async sequence(){throw new Error("private acquisition error");},async execute(){throw new Error("unexpected");},async close(){await blocked;}};
 });
 const database=new TursoKnowledgeDatabase(client);
 try{
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  assert.equal(opened,1);
 }finally{release();}
});
