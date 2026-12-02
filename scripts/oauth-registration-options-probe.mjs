// Temporary one-shot registration preflight. Never registers a client.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {request} from "node:https";
const issuer="https://black-surf-581c.cloudflareaccess.com";
const origin="https://pmcp.gunesis.net";
const config=JSON.parse(readFileSync(new URL("../wrangler.json",import.meta.url),"utf8"));
assert.equal(config.vars.PMCP_FREE_TIER_VERIFIED,"false");
assert.equal(config.vars.PMCP_ACCESS_ISSUER,issuer);
assert.equal(config.vars.PMCP_RESOURCE_URL,origin+"/mcp");
assert.deepEqual(config.observability,{logs:{enabled:true,invocation_logs:false},traces:{enabled:false},redact_query_string:true});
await new Promise(resolve=>{
 let settled=false;
 let timer;
 const finish=result=>{
  if(settled)return;
  settled=true;
  clearTimeout(timer);
  console.log(JSON.stringify({probe:"registration-options",...result}));
  if(!Number.isInteger(result.status))process.exitCode=1;
  resolve();
 };
 const req=request(issuer+"/cdn-cgi/access/oauth/registration",{method:"OPTIONS",agent:false,headers:{
  Origin:origin,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"content-type"
 }},res=>{
  const values=res.headersDistinct["access-control-allow-origin"]??[];
  const allowOrigin=values.length===0?"absent":values.length!==1?"multiple":values[0]===origin?"exact":values[0]==="*"?"wildcard":"other";
  const tokens=name=>(res.headersDistinct[name]??[]).flatMap(v=>v.split(",").map(t=>t.trim()));
  const methods=tokens("access-control-allow-methods");
  const headers=tokens("access-control-allow-headers").map(v=>v.toLowerCase());
  const permitsPost=methods.includes("POST")||methods.includes("*");
  const permitsContentType=headers.includes("content-type")||headers.includes("*");
  const status=res.statusCode;
  finish({status,allowOrigin,permitsPost,permitsContentType,redirect:status>=300&&status<400,
   preflightCompatible:status>=200&&status<300&&(allowOrigin==="exact"||allowOrigin==="wildcard")&&permitsPost&&permitsContentType});
  res.destroy();
 });
 req.on("error",()=>finish({outcome:"transport-error"}));
 timer=setTimeout(()=>{finish({outcome:"deadline"});req.destroy();},10000);
 req.end();
});
