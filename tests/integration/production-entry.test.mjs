import { DeploymentBudget } from "../../src/application/DeploymentBudget.ts";
import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const executable=fileURLToPath(new URL("../../pmcp.ts",import.meta.url));
const config={PMCP_RESOURCE_URL:"https://pmcp.example/mcp",PMCP_OAUTH_ISSUER:"https://auth.example",
 PMCP_OAUTH_JWKS_URL:"https://auth.example/jwks",PMCP_OAUTH_INTROSPECTION_URL:"https://auth.example/introspect",
 PMCP_OAUTH_INTROSPECTION_CLIENT_ID:"client",PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET:"private-secret",
 TURSO_DATABASE_URL:"https://pmcp.example",TURSO_AUTH_TOKEN:"private-token",PMCP_PORT:"8080"};

test("production executable refuses missing configuration, invalid port and unverified Free-tier deployment",()=>{
 for(const env of [{},{...config,PMCP_PORT:"0",PMCP_FREE_TIER_VERIFIED:"true"},config]){
  const result=spawnSync(process.execPath,[executable],{env,encoding:"utf8",timeout:10000});
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.match(result.stderr,/PMCP startup or shutdown failed/);
  assert.doesNotMatch(result.stderr,/private-secret|private-token|pmcp\.example/);
 }
});

test("production database allowance must be explicitly allocated before remote connection",()=>{
 const allowance={PMCP_DB_MAX_TRANSACTIONS:"10",PMCP_DB_MAX_STATEMENTS:"100",
 PMCP_DB_MAX_RETURNED_ROWS:"1000",PMCP_DB_MAX_AFFECTED_ROWS:"100",PMCP_DB_MAX_ACCOUNTED_BYTES:"65536"};
 for(const env of [{...config,PMCP_FREE_TIER_VERIFIED:"true"},{...config,PMCP_FREE_TIER_VERIFIED:"true",...allowance,PMCP_DB_MAX_STATEMENTS:"0"}]){
  const result=spawnSync(process.execPath,[executable],{env,encoding:"utf8",timeout:10000});
  assert.ifError(result.error);assert.equal(result.status,1);
  assert.match(result.stderr,/PMCP startup or shutdown failed/);
 }
 for(const key of Object.keys(allowance)){
  for(const value of [undefined,"0","-1","1.5","1e3"," 1","9007199254740999"]){
   assert.throws(()=>new DeploymentBudget().read({...allowance,[key]:value}),/allowance/);
  }
 }
 const budget=new DeploymentBudget().read({...allowance,PMCP_DB_MAX_TRANSACTIONS:"1"});
 budget.begin("read");
 assert.throws(()=>budget.begin("read"),/Aggregate database budget exhausted/);
});
