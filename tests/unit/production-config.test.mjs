import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DeploymentBudget} from "../../src/application/DeploymentBudget.ts";
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
test("the Worker build configuration holds only what every stage shares",()=>{
 const config=read("../../wrangler.json");
 const local=read("../fixtures/worker/wrangler.local.json");
 assert.equal(config.name,"pmcp");
 assert.equal(config.main,"worker.ts");
 assert.equal(config.compatibility_date,local.compatibility_date);
 assert.deepEqual(config.compatibility_flags,local.compatibility_flags);
 assert.deepEqual(config.observability,{logs:{enabled:true,invocation_logs:false},traces:{enabled:false},redact_query_string:true});
 assert.deepEqual(config.vars,{"PMCP_DB_MAX_TRANSACTIONS":"256","PMCP_DB_MAX_STATEMENTS":"8192","PMCP_DB_MAX_RETURNED_ROWS":"65536","PMCP_DB_MAX_AFFECTED_ROWS":"8192","PMCP_DB_MAX_ACCOUNTED_BYTES":"33554432"});
 assert.doesNotThrow(()=>new DeploymentBudget().read(config.vars));
 // Stage values come from cicd/cloudflare.json; membership is the Access policy.
 for(const name of ["PMCP_RESOURCE_URL","TURSO_DATABASE_URL","PMCP_ACCESS_AUDIENCE","PMCP_ACCESS_ISSUER","PMCP_ALLOWED_ORIGINS","PMCP_READ_PRINCIPALS","PMCP_WRITE_PRINCIPALS"])assert.ok(!(name in config.vars),name);
 assert.deepEqual(Object.keys(config).sort(),["name","main","compatibility_date","compatibility_flags","observability","vars"].sort());
});
