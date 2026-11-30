import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";

// No provider credentials or account identifiers are supplied to this process.
// This smoke test deliberately exercises only the unconfigured fail-closed path.
const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",WRANGLER_SEND_METRICS:"false",CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:"false"};
const child=spawn("pnpm",["exec","wrangler","dev","--local","--config","tests/wrangler.local.json","--ip","127.0.0.1","--port","18765"],{env,stdio:["ignore","pipe","pipe"],detached:true});
let output="";
child.stdout.on("data",chunk=>{output=(output+chunk).slice(-24000);});
child.stderr.on("data",chunk=>{output=(output+chunk).slice(-24000);});
let spawnError;
child.on("error",error=>{spawnError=error;});
try{
  const deadline=Date.now()+60000;
  let response;
  while(Date.now()<deadline){
    if(spawnError)throw spawnError;
    if(child.exitCode!==null||child.signalCode!==null)throw Error("Wrangler exited before local readiness.");
    try{response=await fetch("http://127.0.0.1:18765/mcp",{signal:AbortSignal.timeout(1000)});break;}
    catch{await sleep(250);}
  }
  assert.ok(response,"Local Worker readiness deadline exceeded.");
  assert.equal(response.status,503);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(await response.text(),"Request unavailable.");
  console.log("Cloudflare local workerd: production entry point loaded; unconfigured ingress fails closed.");
}catch(error){
  console.error(output);throw error;
}finally{
  if(child.pid){
    try{process.kill(-child.pid,"SIGTERM");}catch{}
    if(child.exitCode===null&&child.signalCode===null){
      await Promise.race([once(child,"exit"),sleep(3000)]);
      try{process.kill(-child.pid,"SIGKILL");}catch{}
    }
  }
}
