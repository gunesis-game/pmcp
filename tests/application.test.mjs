import assert from "node:assert/strict";
import {test} from "node:test";
import {get} from "node:http";
import {mkdtempSync,rmSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {DeploymentConfig} from "../src/application/DeploymentConfig.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";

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
 assert.equal(config.read(env).turso.url,env.TURSO_DATABASE_URL);
 assert.equal(config.read({...env,TURSO_DATABASE_URL:"turso://pmcp.example"}).turso.url,"turso://pmcp.example");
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
