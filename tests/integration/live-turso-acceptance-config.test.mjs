import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";

test("live Turso acceptance runs only in the release candidate pipeline, against the rc database",()=>{
 const read=name=>readFileSync(new URL("../../.github/workflows/"+name,import.meta.url),"utf8");
 const e2e=read("e2e-turso.yml"),integration=read("integration.yml"),rc=read("release-candidate.yml"),ci=read("ci.yml");
 // Callable only: no manual or scheduled runs outside the release candidate pipeline.
 for(const workflow of [e2e,integration,rc])assert.match(workflow,/^on:\n  workflow_call:\n/m);
 // Commit loss only: repeating the network-failure fault injection is forbidden by the
 // abandoned-session availability amendment.
 assert.ok(e2e.includes("PMCP_NETWORK_SCOPE: commit-loss"));
 assert.ok(!e2e.includes("PMCP_NETWORK_SCOPE: network-failure"));
 assert.ok(!e2e.includes("PMCP_RECOVERY_PROBE_ID"));
 for(const workflow of [e2e,integration])for(const line of workflow.split("\n").filter(l=>l.includes("node scripts/live-turso")))
  assert.ok(line.includes('TURSO_DATABASE_URL="$(node scripts/cicd/test-database.mjs url)"'),line);
 // Usage check, reset, deploy, integration, e2e-turso in that order, one release candidate at a time.
 assert.deepEqual([...rc.matchAll(/^  ([a-z0-9-]+):\n/gm)].map(m=>m[1]),["usage","reset","deploy","integration","e2e-turso","e2e-oauth2","e2e-oauth2-s2-drill","record"]);
 assert.ok(rc.includes("needs: usage")&&rc.includes("needs: reset")&&rc.includes("needs: deploy")&&rc.includes("needs: integration"));
 assert.ok(rc.includes("node scripts/cicd/turso-usage.mjs check"));
 assert.match(ci,/TURSO_PLATFORM_API_TOKEN: \$\{\{ secrets\.TURSO_PLATFORM_API_TOKEN \}\}/);
 assert.match(ci,/uses: \.\/\.github\/workflows\/release-candidate\.yml/);
 assert.match(ci,/group: pmcp-release-candidate\n\s+cancel-in-progress: false/);
});

test("tests take the release candidate database and refuse production",async()=>{
 const {testDatabaseHost,dropStatements}=await import("../../scripts/cicd/test-database.mjs");
 const config=JSON.parse(readFileSync(new URL("../../cicd/cloudflare.json",import.meta.url),"utf8"));
 assert.equal(testDatabaseHost(config),new URL(config.stages.rc.database).hostname);
 assert.throws(()=>testDatabaseHost({...config,stages:{...config.stages,rc:config.stages.production}}),/differ/);
 for(const file of ["live-turso-readonly-probe.mjs","live-turso-acceptance.mjs","live-turso-network-acceptance.mjs"]){
  const script=readFileSync(new URL("../../scripts/"+file,import.meta.url),"utf8");
  assert.ok(script.includes("testDatabaseHost()"),file);
  assert.ok(!script.includes(new URL(config.stages.production.database).hostname),file);
 }
 assert.deepEqual(dropStatements([
  {type:"table",name:"collections"},{type:"index",name:"by_name"},{type:"trigger",name:"t"},{type:"view",name:"v"},
  {type:"table",name:"sqlite_sequence"},{type:"table",name:"_litestream_seq"},{type:"table",name:"libsql_wasm_func_table"},{type:"table",name:"__turso_internal_mvcc_meta"},
  {type:"index",name:"auto",auto:true},{type:"table",name:'odd"name'}]),
  ['DROP TRIGGER IF EXISTS "t"','DROP VIEW IF EXISTS "v"','DROP INDEX IF EXISTS "by_name"','DROP TABLE IF EXISTS "collections"','DROP TABLE IF EXISTS "odd""name"']);
});

test("live Turso script rejects missing or ambiguous scope before provider access",()=>{
 const script=new URL("../../scripts/live-turso-network-acceptance.mjs",import.meta.url);
 const env={...process.env,TURSO_DATABASE_URL:"https://invalid.example",TURSO_AUTH_TOKEN:"synthetic",TURSO_READ_ONLY_AUTH_TOKEN:"restricted"};
 delete env.PMCP_NETWORK_SCOPE;
 delete env.PMCP_RECOVERY_PROBE_ID;
 for(const extra of [{},{PMCP_NETWORK_SCOPE:"unknown"},{PMCP_NETWORK_SCOPE:"commit-loss",PMCP_RECOVERY_PROBE_ID:"network-acceptance-f0098b0c-fc24-4d38-b562-98037955660d"}]){
  const result=spawnSync(process.execPath,[script.pathname],{env:{...env,...extra},encoding:"utf8",timeout:10000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/failed at stage: configuration/);
  assert.equal(result.stdout,"");
 }
});
