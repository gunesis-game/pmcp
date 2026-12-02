// Read-only inspection of the installed, frozen Wrangler configuration schema.
// No network, account credentials, config generation or deployment.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const root=new URL("../node_modules/wrangler/",import.meta.url);
const manifest=JSON.parse(readFileSync(new URL("package.json",root),"utf8"));
assert.equal(manifest.version,"4.163.0");
const schema=JSON.parse(readFileSync(new URL("config-schema.json",root),"utf8"));
const observations=[];
function walk(node,path){
 if(!node||typeof node!=="object")return;
 for(const [key,value] of Object.entries(node)){
  if(["observability","redact_query_string","invocation_logs","head_sampling_rate","logs","traces"].includes(key)&&path.endsWith("/properties")){
   observations.push({path:path+"/"+key,schema:value});
  }
  walk(value,path+"/"+key);
 }
}
walk(schema,"");
assert.ok(observations.some(entry=>entry.path.endsWith("/observability")),"Missing observability schema");
console.log("Pinned Wrangler observability schema:",manifest.version);
for(const entry of observations)console.log(JSON.stringify(entry));
console.log("Query-string redaction property declared:",observations.some(entry=>entry.path.endsWith("/redact_query_string")));
