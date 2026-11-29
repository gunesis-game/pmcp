import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtempSync,rmSync,readFileSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {DeploymentConfig} from "../src/application/DeploymentConfig.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";

test("application composition requires authentication and isolates ephemeral security files",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"pmcp-"));
 const previous=process.umask(0o077);
 const db=new DatabaseSync(":memory:");
 let app;
 try{
  db.exec(readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8"));
  app=new PmcpApplication({database:new SqliteKnowledgeDatabase(db),resource:"https://pmcp.example/mcp",
   issuer:"https://auth.example",jwksUri:"https://auth.example/jwks",introspection:{endpoint:"https://auth.example/introspect",clientId:"client",clientSecret:"test"},
   dataDirectory:dir,origins:[]});
  assert.deepEqual(readdirSync(dir).sort(),["security.sqlite","telemetry.sqlite"]);
  const metadata=await app.fetch(new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",{headers:{Host:"pmcp.example"}}),"peer");
  assert.equal(metadata.status,200);
  const denied=await app.fetch(new Request("https://pmcp.example/mcp",{method:"POST",headers:{Host:"pmcp.example","Content-Type":"application/json"},body:"{}"}),"peer");
  assert.equal(denied.status,401);
  assert.equal((await app.fetch(new Request("https://pmcp.example/other"),"peer")).status,404);
  assert.equal(db.prepare("SELECT count(*) AS n FROM collections").get().n,0);
  await app.close();
  assert.equal((await app.fetch(new Request("https://pmcp.example/mcp"),"peer")).status,503);
 }finally{await app?.close();db.close();process.umask(previous);rmSync(dir,{recursive:true,force:true});}
});

test("deployment configuration fails closed without required secrets or free-tier verification",()=>{
 const config=new DeploymentConfig();
 assert.throws(()=>config.read({}),/PMCP_RESOURCE_URL/);
 const env={PMCP_RESOURCE_URL:"https://pmcp.example/mcp",PMCP_OAUTH_ISSUER:"https://auth.example",PMCP_OAUTH_JWKS_URL:"https://auth.example/jwks",
 PMCP_OAUTH_INTROSPECTION_URL:"https://auth.example/introspect",TURSO_DATABASE_URL:"libsql://pmcp.example",TURSO_AUTH_TOKEN:"test",
 PMCP_DATA_DIRECTORY:"data",PMCP_OAUTH_INTROSPECTION_CLIENT_ID:"client",PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET:"test"};
 assert.throws(()=>config.read(env),/Free-tier/);
 assert.equal(config.read({...env,PMCP_FREE_TIER_VERIFIED:"true"}).turso.url,env.TURSO_DATABASE_URL);
 assert.throws(()=>config.read({...env,PMCP_FREE_TIER_VERIFIED:"true",TURSO_DATABASE_URL:"file:local.db"}),/Remote Turso/);
});
