import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
test("production Worker configuration is dedicated and fails closed by default",()=>{
 const config=read("../wrangler.json");
 const local=read("./wrangler.local.json");
 assert.equal(config.name,"pmcp");
 assert.equal(config.main,"worker.ts");
 assert.equal(config.compatibility_date,local.compatibility_date);
 assert.deepEqual(config.compatibility_flags,local.compatibility_flags);
 assert.equal(config.workers_dev,false);
 assert.equal(config.preview_urls,false);
 assert.deepEqual(config.routes,[{pattern:"pmcp.gunesis.net",custom_domain:true}]);
 assert.deepEqual(config.vars,{PMCP_RESOURCE_URL:"https://pmcp.gunesis.net/mcp",PMCP_ALLOWED_ORIGINS:"",PMCP_FREE_TIER_VERIFIED:"false",PMCP_READ_PRINCIPALS:"",PMCP_WRITE_PRINCIPALS:""});
 assert.deepEqual(Object.keys(config).sort(),["name","main","compatibility_date","compatibility_flags","workers_dev","preview_urls","routes","vars"].sort());
});
