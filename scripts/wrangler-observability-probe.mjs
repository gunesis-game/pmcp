// Synthetic-only CLI semantic probe. Never deploy or use account credentials.
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const production=JSON.parse(readFileSync(new URL("../wrangler.json",import.meta.url),"utf8"));
assert.equal(production.vars.PMCP_FREE_TIER_VERIFIED,"false");
const dir=mkdtempSync(join(tmpdir(),"pmcp-observability-"));
try {
 writeFileSync(join(dir,"worker.js"),'export default {fetch(){return new Response("synthetic");}};');
 const candidates=[
  ["redaction-only",{redact_query_string:true}],
  ["disabled",{enabled:false,redact_query_string:true}],
  ["logs-only",{logs:{enabled:true,invocation_logs:true},traces:{enabled:false},redact_query_string:true}]
 ];
 for(const [label,observability] of candidates){
  const config=join(dir,"wrangler.json");
  writeFileSync(config,JSON.stringify({name:"pmcp-observability-probe",main:"worker.js",compatibility_date:production.compatibility_date,workers_dev:false,preview_urls:false,observability}));
  const result=spawnSync("pnpm",["exec","wrangler","deploy","--dry-run","--config",config,"--outdir",join(dir,"out-"+label)],{
   encoding:"utf8",timeout:30000,
   env:{PATH:process.env.PATH,HOME:dir,CI:"true",WRANGLER_SEND_METRICS:"false",CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:"false"}
  });
  if(result.error||result.signal)throw new Error("Probe execution failed: "+label);
  console.log("Observability candidate:",label,"exit:",result.status);
  console.log(result.stdout);console.log(result.stderr);
  if(label==="redaction-only")assert.notEqual(result.status,0,"Expected known negative control");
  else if(result.status===0)assert.match(result.stdout,/--dry-run: exiting now/);
 }
}finally{rmSync(dir,{recursive:true,force:true});}
