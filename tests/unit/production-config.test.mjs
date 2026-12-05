import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DeploymentBudget} from "../../src/application/DeploymentBudget.ts";
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
test("production Worker configuration is dedicated and fails closed by default",()=>{
 const config=read("../../wrangler.json");
 const local=read("../fixtures/worker/wrangler.local.json");
 assert.equal(config.name,"pmcp");
 assert.equal(config.main,"worker.ts");
 assert.equal(config.compatibility_date,local.compatibility_date);
 assert.deepEqual(config.compatibility_flags,local.compatibility_flags);
 assert.equal(config.workers_dev,false);
 assert.equal(config.preview_urls,false);
 assert.deepEqual(config.routes,[{pattern:"pmcp.gunesis.net",custom_domain:true}]);
 assert.deepEqual(config.observability,{logs:{enabled:true,invocation_logs:false},traces:{enabled:false},redact_query_string:true});
 assert.deepEqual(config.vars,{"PMCP_RESOURCE_URL":"https://pmcp.gunesis.net/mcp","PMCP_ALLOWED_ORIGINS":"","PMCP_FREE_TIER_VERIFIED":"false","PMCP_ACCESS_AUDIENCE":"fc9642664e653cb483db0b6c5dcb4343007d1fcec7a359fc9a7d24b7812b91bc","PMCP_ACCESS_ISSUER":"https://black-surf-581c.cloudflareaccess.com","TURSO_DATABASE_URL":"turso://pmcp-marchuanv.aws-eu-west-1.turso.io","PMCP_DB_MAX_TRANSACTIONS":"256","PMCP_DB_MAX_STATEMENTS":"8192","PMCP_DB_MAX_RETURNED_ROWS":"65536","PMCP_DB_MAX_AFFECTED_ROWS":"8192","PMCP_DB_MAX_ACCOUNTED_BYTES":"33554432"});
 assert.doesNotThrow(()=>new DeploymentBudget().read(config.vars));
 // Membership is decided by the Cloudflare Access policy, not by Worker configuration.
 assert.ok(!("PMCP_READ_PRINCIPALS" in config.vars) && !("PMCP_WRITE_PRINCIPALS" in config.vars));
 assert.deepEqual(Object.keys(config).sort(),["name","main","compatibility_date","compatibility_flags","workers_dev","preview_urls","routes","observability","vars"].sort());
});
