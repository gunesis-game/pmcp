import assert from "node:assert/strict";
import {test} from "node:test";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {PmcpProcess} from "../../src/application/PmcpProcess.ts";
import {SqliteKnowledgeDatabase} from "../../src/storage/SqliteKnowledgeDatabase.ts";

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


test("production executable exits after startup failure or cancellation despite stalled SDK close",{timeout:25000},async()=>{
 for(const cancelled of [false,true]){
  const calls=[];
  const server=createServer(async(request,response)=>{
   let body="";
   for await(const chunk of request)body+=chunk;
   const payload=JSON.parse(body);
   if(payload.requests.some(item=>item.type==="close")){calls.push("close");return;}
   const sql=payload.requests.find(item=>item.type==="sequence")?.sql;
   calls.push(sql??"unexpected");
   if(!["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","ROLLBACK"].includes(sql)){response.writeHead(500).end();return;}
   response.writeHead(200,{"Content-Type":"application/json"});
   response.end(JSON.stringify({baton:"test-baton",base_url:null,results:[
    {type:"ok",response:{type:"sequence"}},
    {type:"ok",response:{type:"get_autocommit",is_autocommit:!(cancelled&&sql==="BEGIN IMMEDIATE")}}
   ]}));
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  let child,exited,timer;
  try{
   const token=a=>["e30",Buffer.from(JSON.stringify({a,id:"database"})).toString("base64url"),"c2ln"].join(".");
   // Redirect only the test database hostname; no real provider credentials or requests.
   const preload=`
    const original=globalThis.fetch;
    globalThis.fetch=(input,options)=>{
     const url=new URL(input);
     if(url.hostname!=="pmcp.example")throw new Error("Unexpected network destination");
     if(${cancelled}&&String(options?.body).includes("BEGIN IMMEDIATE"))process.emit("SIGTERM");
     return original(${JSON.stringify("http://127.0.0.1:"+server.address().port)}+url.pathname,options);
    };
   `;
   const env={...process.env,PMCP_RESOURCE_URL:"https://pmcp.example/mcp",PMCP_OAUTH_ISSUER:"https://auth.example",
    PMCP_OAUTH_JWKS_URL:"https://auth.example/jwks",PMCP_OAUTH_INTROSPECTION_URL:"https://auth.example/introspect",
    PMCP_OAUTH_INTROSPECTION_CLIENT_ID:"client",PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET:"test",PMCP_ALLOWED_ORIGINS:"",
    TURSO_DATABASE_URL:"https://pmcp.example",TURSO_AUTH_TOKEN:token("rw"),TURSO_READ_ONLY_AUTH_TOKEN:token("ro"),
    PMCP_PORT:"12345",PMCP_FREE_TIER_VERIFIED:"true",PMCP_DB_MAX_TRANSACTIONS:"100",PMCP_DB_MAX_STATEMENTS:"100",
    PMCP_DB_MAX_RETURNED_ROWS:"100",PMCP_DB_MAX_AFFECTED_ROWS:"100",PMCP_DB_MAX_ACCOUNTED_BYTES:"100000"};
   child=spawn(process.execPath,["--import","data:text/javascript;base64,"+Buffer.from(preload).toString("base64"),"pmcp.ts"],
    {cwd:new URL("../../",import.meta.url),env,stdio:["ignore","pipe","pipe"]});
   exited=once(child,"close");
   let errors="";
   child.stderr.on("data",chunk=>{errors+=chunk;});
   child.stdout.resume();
   const result=await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Executable did not exit: "+errors)),10000);})]);
   assert.deepEqual(result,[cancelled?0:1,null],errors);
   assert.deepEqual(calls,cancelled?["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","ROLLBACK","close"]:["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","close"]);
   if(cancelled)assert.equal(errors,"");
   else assert.match(errors,/PMCP startup or shutdown failed/);
  }finally{
   clearTimeout(timer);
   if(child&&child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");
   await exited?.catch(()=>{});
   server.closeAllConnections();
   await new Promise(resolve=>server.close(resolve));
  }
 }
});
