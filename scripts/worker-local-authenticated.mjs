import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";

// No provider credentials or account identifiers are supplied to this process.
// Local-only authenticated acceptance; no live provider access.
const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",WRANGLER_SEND_METRICS:"false",CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:"false"};
const child=spawn("pnpm",["exec","wrangler","dev","--local","--config","tests/wrangler.authenticated.local.json","--ip","127.0.0.1","--port","18766"],{env,stdio:["ignore","pipe","pipe"],detached:true});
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
    try{response=await fetch("http://127.0.0.1:18766/mcp",{signal:AbortSignal.timeout(15000)});break;}
    catch{await sleep(250);}
  }
  assert.ok(response,"Local Worker readiness deadline exceeded.");
  assert.equal(response.status,200);
  assert.equal(await response.text(),"Authenticated local acceptance passed.");
  console.log("Cloudflare local workerd: authenticated fixture passed; real OAuth, schema gate, SDK and Fetch adapter; simulated providers.");
  const cross=path=>fetch("http://127.0.0.1:18766/cross/"+path,{signal:AbortSignal.timeout(10000)});
  const expect=async(path,code)=>{
    const res=await cross(path);const body=await res.text();assert.equal(res.status,code,body);return {res,body};
  };
  await expect("setup",200);
  await expect("no-edge",503);
  await expect("anonymous",401);
  const stats=async()=>JSON.parse((await expect("stats",200)).body);
  assert.deepEqual(await stats(),{keys:0,checks:0,transactions:0,queries:0,unexpected:0,active:0,peak:0,starts:1});
  const list=async()=>{
    const {res,body}=await expect("list",200);
    assert.equal(res.headers.get("cache-control"),"no-store");
    const result=JSON.parse(res.headers.get("content-type").includes("text/event-stream")?body.split("\n").find(line=>line.startsWith("data: ")).slice(6):body);
    assert.equal(result.id,1);
    assert.deepEqual(result.result.tools.map(t=>t.name).sort(),["get_knowledge","search_guide","search_knowledge","write_guide","write_knowledge"]);
  };
  await list();await list();
  await Promise.all([list(),list(),list()]);
  let state=await stats();
  assert.deepEqual({...state,peak:0},{keys:1,checks:5,transactions:1,queries:2,unexpected:0,active:0,peak:0,starts:1});
  assert.ok(state.peak>=2,"Independent workerd requests must overlap at introspection.");
  await expect("revoke",200);await expect("list",401);
  await expect("outage",200);
  assert.doesNotMatch((await expect("list",503)).body,/private fixture failure/);
  state=await stats();assert.equal(state.checks,7);assert.equal(state.unexpected,0);assert.equal(state.active,0);
  console.log("Cloudflare local workerd: separate and overlapping requests passed; cached schema/JWKS, fresh introspection, synthetic ingress.");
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
