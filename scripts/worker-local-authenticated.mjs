import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";

// No provider credentials or account identifiers are supplied to this process.
// Local-only authenticated acceptance; no live provider access.
const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",WRANGLER_SEND_METRICS:"false",CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:"false"};
const child=spawn("pnpm",["exec","wrangler","dev","--local","--config","tests/fixtures/worker/wrangler.authenticated.local.json","--ip","127.0.0.1","--port","18766"],{env,stdio:["ignore","pipe","pipe"],detached:true});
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
  const turso=await fetch("http://127.0.0.1:18766/turso",{signal:AbortSignal.timeout(15000)});
  assert.equal(turso.status,200);
  assert.equal(await turso.text(),"Turso SDK acceptance passed.");
  console.log("Cloudflare local workerd: actual Turso Session SDK; simulated HTTP provider, read/write routing, schema, commit, rollback and uncertain commit rejection.");
  const integrated=await fetch("http://127.0.0.1:18766/integrated",{signal:AbortSignal.timeout(15000)});
  assert.equal(integrated.status,200);
  const report=await integrated.json();
  assert.equal(report.message,"Integrated production entry acceptance passed.");
  assert.equal(report.metrics.length,10);
  console.log("Integrated fixture resource profile (synthetic payload bytes, logical provider calls, local elapsed time; not billable usage):");
  for(const metric of report.metrics)console.log(JSON.stringify(metric));
  console.log("Cloudflare local workerd: configured production entry, OAuth, MCP and actual Turso SDK; shared database budget, authenticated publication and retrieval, read and write for every admitted identity, and credential routing verified against simulated providers.");
  console.log("Cloudflare local workerd: outbound allowance exhaustion rolled back staged publication, closed session and permitted a fresh request.");
  const cross=path=>fetch("http://127.0.0.1:18766/cross/"+path,{signal:AbortSignal.timeout(10000)});
  const expect=async(path,code)=>{
    const res=await cross(path);const body=await res.text();assert.equal(res.status,code,body);return {res,body};
  };
  await expect("setup",200);
  await expect("no-edge",503);
  const stats=async()=>JSON.parse((await expect("stats",200)).body);
  const until=async(predicate)=>{
    const deadline=Date.now()+4000;
    while(Date.now()<deadline){
      const state=await stats();if(predicate(state))return;
      await sleep(10);
    }
    assert.fail("Expected runtime overlap was not observed.");
  };
  // The second HTTP invocation must fail closed while the first owns startup.
  const startup=expect("anonymous",401);
  await until(state=>state.starting);
  await expect("anonymous",503);
  await startup;
  await expect("anonymous",401);
  assert.deepEqual(await stats(),{keys:0,checks:0,transactions:0,queries:0,unexpected:0,active:0,peak:0,starts:1,keyActive:0,keyPeak:0,starting:false,bodyCancelled:0,abortReads:0});
  console.log("Cloudflare local workerd: concurrent startup rejected without sharing pending initialization.");
  const list=async()=>{
    const {res,body}=await expect("list",200);
    assert.equal(res.headers.get("cache-control"),"no-store");
    const result=JSON.parse(res.headers.get("content-type").includes("text/event-stream")?body.split("\n").find(line=>line.startsWith("data: ")).slice(6):body);
    assert.equal(result.id,1);
    assert.deepEqual(result.result.tools.map(t=>t.name).sort(),["get_knowledge","search_guide","search_knowledge","write_guide","write_knowledge"]);
  };
  // Cold JWKS retrieval must not await another request's pending I/O.
  // JOSE may fetch independently in the Worker runtime. Both calls must succeed.
  const cold=list();
  await until(state=>state.keyActive===1);
  await Promise.all([cold,list()]);
  let state=await stats();
  assert.equal(state.keys,2);
  assert.equal(state.keyPeak,2);
  assert.equal(state.keyActive,0);
  assert.equal(state.checks,2);
  assert.equal(state.transactions,1);
  console.log("Cloudflare local workerd: overlapping cold JWKS retrieval completed independently.");
  await Promise.all([list(),list(),list()]);
  state=await stats();
  assert.deepEqual({...state,peak:0},{keys:2,checks:5,transactions:1,queries:2,unexpected:0,active:0,peak:0,starts:1,keyActive:0,keyPeak:2,starting:false,bodyCancelled:0,abortReads:0});
  assert.ok(state.peak>=2,"Independent workerd requests must overlap at introspection.");
  // Oversize and cancelled bodies must be rejected before provider access.
  await expect("declared",413);
  await expect("oversize",413);
  state=await stats();assert.equal(state.bodyCancelled,1);
  await expect("pre-abort",503);
  state=await stats();assert.equal(state.bodyCancelled,1);assert.equal(state.abortReads,0);
  // Zero stream high-water mark prevents eager pull before ingress.
  // The abort is triggered only when the transport actually reads the body.
  await expect("abort",503);
  state=await stats();
  assert.equal(state.abortReads,1);
  assert.equal(state.bodyCancelled,2);
  assert.equal(state.checks,5);
  await expect("ambiguous",400);
  assert.equal((await stats()).checks,6);
  await list();
  assert.equal((await stats()).checks,7);
  console.log("Cloudflare local workerd: body limits, stream cancellation, strict JSON and recovery passed.");
  // Advance the fixture wall clock, not production JOSE configuration.
  await expect("rotate",200);
  await expect("list",401); // Unknown kid during the configured cooldown.
  state=await stats();assert.equal(state.keys,2);assert.equal(state.checks,7);
  await expect("old-token",401); // Cached old key cannot bypass online revocation.
  assert.equal((await stats()).checks,8);
  await expect("advance-cooldown",200);
  await list();
  state=await stats();assert.equal(state.keys,3);assert.equal(state.checks,9);
  await expect("old-token",401); // Old key no longer in refreshed set.
  assert.equal((await stats()).checks,9);
  await expect("advance-expiry",200);
  await expect("key-outage",200);
  assert.doesNotMatch((await expect("list",503)).body,/private key fixture failure/);
  state=await stats();assert.equal(state.keys,4);assert.equal(state.checks,9);
  await expect("key-recover",200);
  // Backoff uses the real monotonic clock, not the fixture wall clock.
  await sleep(1200);
  await list();
  state=await stats();assert.equal(state.keys,5);assert.equal(state.checks,10);
  assert.equal(state.transactions,1);
  console.log("Cloudflare local workerd: JWKS rotation, cooldown, expiry, outage and recovery passed.");
  await expect("revoke",200);await expect("list",401);
  await expect("outage",200);
  assert.doesNotMatch((await expect("list",503)).body,/private fixture failure/);
  state=await stats();assert.equal(state.checks,12);assert.equal(state.unexpected,0);assert.equal(state.active,0);
  console.log("Cloudflare local workerd: separate and overlapping requests passed; cached schema/JWKS, fresh introspection, synthetic ingress.");
  // Charge anonymous requests against the same established peer bucket.
  // Allow one fixed-window boundary crossing during the bounded test.
  let rejected=false;
  for(let n=0;n<241;n++){
    const res=await cross("anonymous");await res.text();
    if(res.status===429){assert.ok(Number(res.headers.get("retry-after"))>0);rejected=true;break;}
    assert.equal(res.status,401);
  }
  assert.ok(rejected,"Ingress rate limit did not reject.");
  assert.equal((await stats()).checks,12);
  console.log("Cloudflare local workerd: peer ingress exhaustion rejected before authentication.");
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
