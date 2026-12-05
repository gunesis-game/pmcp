import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:http";

// No provider credentials or account identifiers are supplied to this process.
// First load the production entry, then exercise native redirect handling in a test-only entry.
const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",WRANGLER_SEND_METRICS:"false",CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:"false"};
async function run(entry,check){
const child=spawn("pnpm",["exec","wrangler","dev",...entry,"--local","--config","tests/fixtures/worker/wrangler.local.json","--ip","127.0.0.1","--port","18765"],{env,stdio:["ignore","pipe","pipe"],detached:true});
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
    try{response=await fetch("http://127.0.0.1:18765/mcp",{signal:AbortSignal.timeout(Math.min(15000,Math.max(1,deadline-Date.now())))});break;}
    catch{await sleep(250);}
  }
  assert.ok(response,"Local Worker readiness deadline exceeded.");
  await check(response);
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
}
await run([],async response=>{
  assert.equal(response.status,503);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(await response.text(),"Request unavailable.");
  console.log("Cloudflare local workerd: production entry point loaded; unconfigured ingress fails closed.");
});
const observed=[];
const start=async handler=>{
  const server=createServer(handler);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  return server;
};
const origin=server=>"http://127.0.0.1:"+server.address().port;
const target=await start((req,res)=>{
  observed.push({authorization:req.headers.authorization,method:req.method});
  req.resume();res.end("ok");
});
let source;
try{
  source=await start((req,res)=>{
    observed.push({authorization:req.headers.authorization,method:req.method});
    req.resume();
    res.writeHead(307,{location:origin(target)+"/destination"});res.end();
  });
  await run(["tests/fixtures/worker/worker-redirect-fixture.mjs"],async response=>{
    assert.equal(response.status,200);
    await response.text();
    const result=await fetch("http://127.0.0.1:18765/probe?source="+encodeURIComponent(origin(source)),{signal:AbortSignal.timeout(5000)});
    assert.equal(result.status,200);
    assert.equal(await result.text(),"ok");
    assert.deepEqual(observed,[{authorization:"Bearer synthetic",method:"POST"},{authorization:undefined,method:"POST"}]);
    console.log("Cloudflare local workerd: cross-origin HTTP redirect strips synthetic Authorization; request method remains POST.");
  });
}finally{
  for(const server of [source,target])if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
