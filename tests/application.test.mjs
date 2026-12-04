import assert from "node:assert/strict";
import {test} from "node:test";
import {get} from "node:http";
import {mkdtempSync,rmSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {DatabaseConsumptionBudget} from "../src/storage/DatabaseConsumptionBudget.ts";
import {DeploymentConfig} from "../src/application/DeploymentConfig.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {WorkerApplication} from "../src/application/WorkerApplication.ts";

test("application composition requires authentication without local security files",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"pmcp-"));
 const db=new DatabaseSync(":memory:");
 let app;
 try{
  app=await PmcpApplication.create({database:new SqliteKnowledgeDatabase(db),resource:"https://pmcp.example/mcp",
   issuer:"https://auth.example",jwksUri:"https://auth.example/jwks",introspection:{endpoint:"https://auth.example/introspect",clientId:"client",clientSecret:"test"},
   origins:[]});
  assert.deepEqual(readdirSync(dir).sort(),[]);
  const metadata=await app.fetch(new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{headers:{Host:"pmcp.example"}}),"peer");
  assert.equal(metadata.status,200);
  const denied=await app.fetch(new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:"pmcp.example","Content-Type":"application/json"},body:"{}"}),"peer");
  assert.equal(denied.status,401);
  assert.equal((await app.fetch(new Request("https://pmcp.example/other"),"peer")).status,404);
  assert.equal(db.prepare("SELECT count(*) AS n FROM collections").get().n,0);
  await app.close();
  assert.equal((await app.fetch(new Request("https://pmcp.example/mcp"),"peer")).status,503);
 }finally{await app?.close();db.close();rmSync(dir,{recursive:true,force:true});}
});

test("deployment configuration fails closed without required secrets or a remote database URL",()=>{
 const config=new DeploymentConfig();
 assert.throws(()=>config.read({}),/PMCP_RESOURCE_URL/);
 const env={PMCP_RESOURCE_URL:"https://pmcp.example/mcp",PMCP_OAUTH_ISSUER:"https://auth.example",PMCP_OAUTH_JWKS_URL:"https://auth.example/jwks",
 PMCP_OAUTH_INTROSPECTION_URL:"https://auth.example/introspect",TURSO_DATABASE_URL:"libsql://pmcp.example",TURSO_AUTH_TOKEN:"test",TURSO_READ_ONLY_AUTH_TOKEN:"restricted",
 PMCP_OAUTH_INTROSPECTION_CLIENT_ID:"client",PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET:"test"};
 assert.equal(config.read(env).turso.url,"https://pmcp.example");
 assert.equal(config.read({...env,TURSO_DATABASE_URL:"turso://pmcp.example"}).turso.url,"https://pmcp.example");
 assert.throws(()=>config.read({...env,TURSO_AUTH_TOKEN:undefined}),/TURSO_AUTH_TOKEN/);
 assert.throws(()=>config.read({...env,TURSO_READ_ONLY_AUTH_TOKEN:undefined}),/TURSO_READ_ONLY_AUTH_TOKEN/);
 assert.throws(()=>config.read({...env,TURSO_READ_ONLY_AUTH_TOKEN:env.TURSO_AUTH_TOKEN}),/Distinct Turso/);
 assert.throws(()=>config.read({...env,TURSO_DATABASE_URL:"file:local.db"}),/Remote Turso/);
});

test("verified startup initializes an empty database before accepting HTTP and rejects structural drift",async()=>{
 const db=new DatabaseSync(":memory:");
 const config={database:new SqliteKnowledgeDatabase(db),resource:"https://pmcp.example/mcp",
  issuer:"https://auth.example",jwksUri:"https://auth.example/jwks",
  introspection:{endpoint:"https://auth.example/introspect",clientId:"client",clientSecret:"test"},origins:[]};
 let listener;
 try{
  assert.throws(()=>new PmcpApplication(config),/verified application startup/);
  const started=await PmcpApplication.listen(config,0);
  listener=started.listener;
  assert.equal(db.prepare("SELECT version FROM pmcp_schema").get().version,1);
  // Native HTTP preserves the public Host header as the trusted TLS proxy would.
  const metadataStatus=host=>new Promise((resolve,reject)=>{
    const request=get({hostname:"127.0.0.1",port:started.port,path:"/.well-known/oauth-protected-resource/mcp",headers:{Host:host}},response=>{
      response.on("error",reject);
      response.on("end",()=>resolve(response.statusCode));
      response.resume();
    });
    request.on("error",reject);
    request.setTimeout(5000,()=>request.destroy(new Error("Test request timed out.")));
  });
  assert.equal(await metadataStatus("pmcp.example"),200);
  assert.equal(await metadataStatus("untrusted.example"),403);
  await listener.close();listener=undefined;
  db.exec("INSERT INTO collections VALUES ('preserved'); ALTER TABLE collections ADD COLUMN unexpected TEXT");
  const before=db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all();
  await assert.rejects(PmcpApplication.listen(config,0),/structure differs/);
  assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all(),before);
  assert.equal(db.prepare("SELECT name FROM collections").get().name,"preserved");
 }finally{await listener?.close();db.close();}
});

test("cancelled verified startup cannot initialize or listen",async()=>{
 const db=new DatabaseSync(":memory:");
 const config={database:new SqliteKnowledgeDatabase(db),resource:"https://pmcp.example/mcp",
  issuer:"https://auth.example",jwksUri:"https://auth.example/jwks",
  introspection:{endpoint:"https://auth.example/introspect",clientId:"client",clientSecret:"test"},origins:[]};
 try{
  const controller=new AbortController();controller.abort();
  await assert.rejects(PmcpApplication.listen(config,0,controller.signal),{name:"AbortError"});
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n,0);
 }finally{db.close();}
});


test("Worker construction and anonymous discovery do not access Turso; authenticated dispatch requires existing schema",async t=>{
 const {generateKeyPair,exportJWK,SignJWT}=await import("jose");
 const resource="https://pmcp.example/mcp",issuer="https://auth.example";
 const {publicKey,privateKey}=await generateKeyPair("ES256");
 const jwk={...await exportJWK(publicKey),kid:"worker-test",alg:"ES256",use:"sig"};
 const now=Math.floor(Date.now()/1000);
 const token=await new SignJWT({iss:issuer,aud:resource,sub:"reader",client_id:"client",jti:"worker-test",scope:"pmcp:read",iat:now,exp:now+300})
  .setProtectedHeader({alg:"ES256",kid:"worker-test",typ:"at+jwt"}).sign(privateKey);
 t.mock.method(globalThis,"fetch",async url=>{
   if(String(url)===issuer+"/keys")return Response.json({keys:[jwk]});
   assert.equal(String(url),issuer+"/introspect");return Response.json({active:true});
 });
 const db=new DatabaseSync(":memory:"),adapter=new SqliteKnowledgeDatabase(db);
 const modes=[];
 const database={transaction(work,signal,mode){modes.push(mode);return adapter.transaction(work,signal,mode);}};
 const consumption=new DatabaseConsumptionBudget({transactions:2,statements:100,returnedRows:1000,affectedRows:100,bytes:1048576});
 const app=PmcpApplication.forWorker({database,consumption,resource,issuer,jwksUri:issuer+"/keys",
   introspection:{endpoint:issuer+"/introspect",clientId:"client",clientSecret:"test"},origins:[]});
 const call=credential=>app.fetch(new Request(resource,{method:"POST",headers:{Host:"pmcp.example","Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25",...(credential?{Authorization:"Bearer "+credential}:{})},
  body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),"peer");
 try{
   assert.deepEqual(modes,[]);
   assert.equal((await app.fetch(new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{headers:{Host:"pmcp.example"}}),"peer")).status,200);
   assert.equal((await call()).status,401);
   assert.deepEqual(modes,[]);
   assert.equal((await call(token)).status,503);
   assert.deepEqual(modes,["read"]);
   assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n,0);
   const initialized=await PmcpApplication.create({database:adapter,resource,issuer,jwksUri:issuer+"/keys",introspection:{endpoint:issuer+"/introspect",clientId:"client",clientSecret:"test"},origins:[]});
   await initialized.close();
   const first=await call(token);assert.equal(first.status,200);await first.text();
   const second=await call(token);assert.equal(second.status,200);await second.text();
   assert.deepEqual(modes,["read","read"]);
   assert.throws(()=>consumption.begin("read"),/Aggregate database budget exhausted/);
 }finally{await app.close();db.close();}
});


test("Cloudflare application rejects legacy origin discovery before authentication or schema access",async t=>{
 const resource="https://pmcp.example/mcp",audience="a".repeat(64);
 let providerCalls=0,transactions=0,preparations=0;
 t.mock.method(globalThis,"fetch",async()=>{providerCalls++;throw Error("unexpected provider request");});
 const app=PmcpApplication.forWorker({resource,origins:[],cloudflare:{issuer:"https://test.cloudflareaccess.com",audience,read:["b".repeat(64)],write:[]},database:{async transaction(){transactions++;throw Error("unexpected transaction");}}});
 try{
  for(const method of ["GET","POST","DELETE"]){
   const request=new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{method,headers:{Host:"pmcp.example","cf-access-jwt-assertion":"synthetic"}});
   const response=await app.fetch(request,"192.0.2.1",async raw=>{preparations++;return raw;},audience);
   assert.equal(response.status,404);
   assert.equal(response.headers.get("cache-control"),"no-store");
  }
  assert.equal(providerCalls,0);assert.equal(transactions,0);assert.equal(preparations,0);
 }finally{await app.close();}
});

// --- Portable Worker composition (merged from worker-application.test.mjs) ---
test("portable Worker composition requires explicit free-tier verification and configuration",async()=>{
  await assert.rejects(WorkerApplication.create({}),/Free-tier verification required/);
  await assert.rejects(WorkerApplication.create({PMCP_FREE_TIER_VERIFIED:"true"}),/Missing or invalid PMCP_RESOURCE_URL/);
});

test("portable Worker composition refuses cancelled startup before provider access",async()=>{
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(WorkerApplication.create({},controller.signal),{name:"AbortError"});
});
