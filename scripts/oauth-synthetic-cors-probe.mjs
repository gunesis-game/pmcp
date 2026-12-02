// Temporary, synthetic-only issuer response-header probe. No credential input.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {request} from "node:https";
const issuer="https://black-surf-581c.cloudflareaccess.com";
const origin="https://pmcp.gunesis.net";
const config=JSON.parse(readFileSync(new URL("../wrangler.json",import.meta.url),"utf8"));
assert.equal(config.vars.PMCP_FREE_TIER_VERIFIED,"false");
assert.equal(config.vars.PMCP_ACCESS_ISSUER,issuer);
assert.equal(config.vars.PMCP_RESOURCE_URL,origin+"/mcp");
assert.deepEqual(config.observability,{logs:{enabled:true,invocation_logs:false},traces:{enabled:false},redact_query_string:true});
const synthetic=()=> "pmcp-synthetic-invalid-"+randomBytes(32).toString("hex");
const client=synthetic();
function classify(response,name,expected){
 const values=response.headersDistinct[name]??[];
 if(values.length===0)return "absent";
 if(values.length!==1)return "multiple";
 if(values[0]===expected)return "exact";
 if(values[0]==="*")return "wildcard";
 return "other";
}
function probe(label,path,fields){
 return new Promise(resolve=>{
  const body=new URLSearchParams(fields).toString();
  let settled=false;
  let timer;
  const finish=result=>{
   if(settled)return;
   settled=true;
   clearTimeout(timer);
   console.log(JSON.stringify({probe:label,...result}));
   resolve(result);
  };
  const req=request(issuer+path,{method:"POST",agent:false,headers:{
   Origin:origin,"Content-Type":"application/x-www-form-urlencoded",
   "Content-Length":Buffer.byteLength(body)
  }},res=>{
   const allowOrigin=classify(res,"access-control-allow-origin",origin);
   const allowCredentials=classify(res,"access-control-allow-credentials","true");
   const status=res.statusCode;
   finish({status,allowOrigin,allowCredentials,
    redirect:status>=300&&status<400,
    corsHeaderCompatible:allowOrigin==="exact"||allowOrigin==="wildcard"});
   // Never consume, print or persist response bodies or arbitrary headers.
   res.destroy();
  });
  req.on("error",()=>finish({outcome:"transport-error"}));
  timer=setTimeout(()=>{
   finish({outcome:"deadline"});
   req.destroy();
  },10000);
  req.end(body);
 });
}
const token=await probe("token","/cdn-cgi/access/oauth/token",{
 grant_type:"authorization_code",client_id:client,code:synthetic(),
 redirect_uri:origin+"/mcp",code_verifier:synthetic()
});
const revoke=await probe("revocation","/cdn-cgi/access/oauth/revoke",{
 client_id:client,token:synthetic(),token_type_hint:"refresh_token"
});
// Transport failures are inconclusive, never silently treated as acceptance.
if(!Number.isInteger(token.status)||!Number.isInteger(revoke.status))process.exitCode=1;
