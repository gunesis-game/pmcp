import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {PmcpProcess} from "../src/application/PmcpProcess.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";

const config=database=>({database,resource:"https://pmcp.example/mcp",
 issuer:"https://auth.example",jwksUri:"https://auth.example/jwks",
 introspection:{endpoint:"https://auth.example/introspect",clientId:"client",clientSecret:"test"},origins:[]});

test("termination during startup waits for database work and removes signal handlers",async()=>{
 const db=new DatabaseSync(":memory:");
 const adapter=new SqliteKnowledgeDatabase(db);
 let entered,release;
 const begin=new Promise(resolve=>{entered=resolve;});
 const gate=new Promise(resolve=>{release=resolve;});
 const counts=["SIGINT","SIGTERM"].map(signal=>process.listenerCount(signal));
 const database={async transaction(work,signal,mode){
   entered();await gate;
   return adapter.transaction(work,signal,mode);
 }};
 let settled=false;
 const running=new PmcpProcess().run(config(database),0).finally(()=>{settled=true;});
 try{
   await begin;
   process.emit("SIGTERM");
   process.emit("SIGINT");
   await Promise.resolve();
   assert.equal(settled,false);
   release();
   await running;
   assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n,0);
   assert.deepEqual(["SIGINT","SIGTERM"].map(signal=>process.listenerCount(signal)),counts);
 }finally{release();await running.catch(()=>{});db.close();}
});

test("failed startup propagates error and removes signal handlers",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
   db.exec("CREATE TABLE unexpected (id INTEGER)");
   const counts=["SIGINT","SIGTERM"].map(signal=>process.listenerCount(signal));
   await assert.rejects(new PmcpProcess().run(config(new SqliteKnowledgeDatabase(db)),0),/nonempty unversioned/);
   assert.deepEqual(["SIGINT","SIGTERM"].map(signal=>process.listenerCount(signal)),counts);
 }finally{db.close();}
});
