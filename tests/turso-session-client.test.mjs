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
