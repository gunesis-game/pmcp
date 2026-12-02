import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {CloudflareIngress} from "../src/transport/CloudflareIngress.ts";
import {AuthenticationAcceptance} from "../src/security/AuthenticationAcceptance.ts";
import {TrustedJwt} from "../src/security/TrustedJwt.ts";

test("temporary authentication acceptance is bounded, defaults closed and never starts knowledge application",async()=>{
 const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64),resource="https://pmcp.example/mcp";
 const principal=await TrustedJwt.principal(issuer,"operator");
 const now=Date.now();
 const env={PMCP_FREE_TIER_VERIFIED:"false",PMCP_RESOURCE_URL:resource,PMCP_AUTH_ACCEPTANCE_UNTIL:String(now+600000),PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:audience,PMCP_READ_PRINCIPALS:principal,PMCP_WRITE_PRINCIPALS:""};
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
 const sign=async sub=>new SignJWT({iss:issuer,aud:[audience],sub,type:"app",iat:Math.floor(now/1000),exp:Math.floor(now/1000)+300}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const assertion=await sign("operator"),unknown=await sign("unknown");
 const edge=(token=assertion,url=resource,method="POST",extra={})=>Object.assign(new Request(url,{method,headers:{"host":new URL(url).host,"cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":token,...extra},...(method==="POST"?{body:'{"method":"tools/call"}'}:{})}),{cf:{colo:"TEST"}});
 let starts=0,calls=0;
 const ingress=new CloudflareIngress({async fetch(){starts++;throw Error("unexpected startup");}});
 const original=globalThis.fetch;
 globalThis.fetch=async(url)=>{calls++;assert.equal(String(url),issuer+"/cdn-cgi/access/certs");return Response.json({keys:[jwk]});};
 try{
  for(const value of [undefined,"",String(now-1),String(now+3600000),"invalid"])assert.equal((await ingress.fetch(edge(),{...env,PMCP_AUTH_ACCEPTANCE_UNTIL:value},audience)).status,503);
  assert.equal(AuthenticationAcceptance.enabled({...env,PMCP_FREE_TIER_VERIFIED:"true"},now),false);
  assert.equal((await ingress.fetch(edge(assertion,"https://other.example/mcp"),env,audience)).status,400);
  assert.equal((await ingress.fetch(edge(assertion,resource,"DELETE"),env,audience)).status,405);
  assert.equal((await ingress.fetch(edge(assertion,resource+"?probe=1","GET"),env,audience)).status,405);
  assert.equal((await ingress.fetch(edge(assertion,resource,"GET"),{...env,PMCP_AUTH_ACCEPTANCE_UNTIL:undefined},audience)).status,503);
  assert.equal((await ingress.fetch(edge(assertion,resource,"POST",{"origin":"https://other.example"}),env,audience)).status,403);
  assert.equal((await ingress.fetch(edge(assertion,resource,"POST",{"cf-access-aud":audience}),env)).status,401);
  assert.equal((await ingress.fetch(edge(assertion,resource,"POST",{"host":"other.example"}),env,audience)).status,403);
  assert.equal(calls,0);
  const request=edge();
  const result=await ingress.fetch(request,env,audience);
  assert.equal(result.status,200);
  assert.equal(result.headers.get("cache-control"),"no-store");
  assert.deepEqual(await result.json(),{authentication:"verified",read:true,write:false,knowledge:"disabled"});
  assert.equal(request.bodyUsed,false);
  assert.equal((await ingress.fetch(edge(unknown),env,audience)).status,401);
  const writeOnly=await ingress.fetch(edge(),{...env,PMCP_READ_PRINCIPALS:"",PMCP_WRITE_PRINCIPALS:principal},audience);
  assert.equal(writeOnly.status,200);
  assert.deepEqual(await writeOnly.json(),{authentication:"verified",read:false,write:true,knowledge:"disabled"});
  const browser=await ingress.fetch(edge(assertion,resource,"GET"),env,audience);
  assert.equal(browser.status,200);
  assert.equal(browser.headers.get("cache-control"),"no-store");
  assert.deepEqual(await browser.json(),{authentication:"verified",read:true,write:false,knowledge:"disabled"});
  assert.equal((await ingress.fetch(edge(assertion,resource,"GET"),env)).status,401);
  assert.equal(starts,0);
 }finally{globalThis.fetch=original;}
});

test("temporary failure codes are fixed and absent deadline preserves normal closed response",async()=>{
 const resource="https://pmcp.example/mcp",audience="a".repeat(64);
 const env={PMCP_RESOURCE_URL:resource,PMCP_FREE_TIER_VERIFIED:"false",PMCP_AUTH_ACCEPTANCE_UNTIL:String(Date.now()+600000),PMCP_ACCESS_ISSUER:"https://test.cloudflareaccess.com",PMCP_ACCESS_AUDIENCE:audience,PMCP_READ_PRINCIPALS:"a".repeat(64),PMCP_WRITE_PRINCIPALS:""};
 const edge=()=>Object.assign(new Request(resource,{headers:{host:"pmcp.example","cf-connecting-ip":"192.0.2.1"}}),{cf:{colo:"TEST"}});
 const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected startup");}});
 const check=async(request,config,expected,status=503)=>{
  const response=await ingress.fetch(request,config);
  assert.equal(response.status,status);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(await response.text(),expected);
 };
 await check(edge(),{...env,PMCP_AUTH_ACCEPTANCE_UNTIL:undefined},"Request unavailable.");
 await check(edge(),{...env,PMCP_AUTH_ACCEPTANCE_UNTIL:"invalid"},"WINDOW_INACTIVE");
 await check(edge(),{...env,PMCP_RESOURCE_URL:"invalid"},"CONFIG_UNAVAILABLE");
 await check(new Request(resource),env,"INGRESS_UNAVAILABLE");
 await check(edge(),{...env,PMCP_ACCESS_ISSUER:"invalid"},"CONFIG_UNAVAILABLE");
 await check(edge(),env,"AUTH_DENIED",401);
});

test("temporary key retrieval failures disclose only fixed stage codes",async t=>{
 const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64),resource="https://pmcp.example/mcp";
 const now=Math.floor(Date.now()/1000);
 const principal=await TrustedJwt.principal(issuer,"operator");
 const {privateKey}=await generateKeyPair("RS256");
 const assertion=await new SignJWT({iss:issuer,aud:[audience],sub:"operator",type:"app",iat:now,exp:now+300}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const env={PMCP_RESOURCE_URL:resource,PMCP_FREE_TIER_VERIFIED:"false",PMCP_AUTH_ACCEPTANCE_UNTIL:String(Date.now()+600000),PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:audience,PMCP_READ_PRINCIPALS:principal,PMCP_WRITE_PRINCIPALS:""};
 let provider;
 t.mock.method(globalThis,"fetch",async (url,options)=>{assert.equal(String(url),issuer+"/cdn-cgi/access/certs");assert.equal(options.redirect,"manual");return provider();});
 for(const [supply,expected] of [
  [()=>{throw Error("private provider detail");},"KEY_FETCH_UNAVAILABLE"],
  [()=>new Response("private provider detail",{status:503}),"KEY_RESPONSE_UNAVAILABLE"],
  [()=>new Response(null,{status:302,headers:{Location:"https://untrusted.example/keys"}}),"KEY_RESPONSE_UNAVAILABLE"],
  [()=>new Response("invalid private detail",{headers:{"Content-Type":"application/json"}}),"KEY_DECODE_UNAVAILABLE"]
 ]){
  provider=supply;
  const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected startup");}});
  const request=Object.assign(new Request(resource,{headers:{host:"pmcp.example","cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":assertion}}),{cf:{colo:"TEST"}});
  const response=await ingress.fetch(request,env,audience);
  assert.equal(response.status,503);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(await response.text(),expected);
 }
});

test("explicit temporary MCP protocol mode initializes and lists no knowledge tools",async t=>{
 const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64),resource="https://pmcp.example/mcp";
 const now=Math.floor(Date.now()/1000),principal=await TrustedJwt.principal(issuer,"operator");
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256"};
 const assertion=await new SignJWT({iss:issuer,aud:[audience],sub:"operator",type:"app",iat:now,exp:now+300}).setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
 const env={PMCP_RESOURCE_URL:resource,PMCP_FREE_TIER_VERIFIED:"false",PMCP_AUTH_ACCEPTANCE_UNTIL:String(Date.now()+600000),PMCP_AUTH_ACCEPTANCE_MODE:"mcp",PMCP_ACCESS_ISSUER:issuer,PMCP_ACCESS_AUDIENCE:audience,PMCP_READ_PRINCIPALS:principal,PMCP_WRITE_PRINCIPALS:principal};
 t.mock.method(globalThis,"fetch",async url=>{assert.equal(String(url),issuer+"/cdn-cgi/access/certs");return Response.json({keys:[jwk]});});
 const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected knowledge startup");}});
 const send=(message,config=env,aud=audience,extra={})=>ingress.fetch(Object.assign(new Request(resource,{method:"POST",headers:{host:"pmcp.example","cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":assertion,"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-11-25",...extra},body:typeof message==="string"?message:JSON.stringify(message)}),{cf:{colo:"TEST"}}),config,aud);
 const decode=async response=>{
  const body=await response.text();
  return response.headers.get("content-type")?.includes("text/event-stream")?JSON.parse(body.split("\n").find(line=>line.startsWith("data: ")).slice(6)):JSON.parse(body);
 };
 const initialize={jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"acceptance-test",version:"1"}}};
 const init=await send(initialize);
 assert.equal(init.status,200);
 assert.equal(init.headers.get("cache-control"),"no-store");
 assert.equal((await decode(init)).result.serverInfo.name,"pmcp-acceptance");
 const listing=await send({jsonrpc:"2.0",id:2,method:"tools/list",params:{}});
 assert.equal(listing.status,200);
 assert.deepEqual((await decode(listing)).result,{tools:[]});
 const call=await send({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"write_knowledge",arguments:{}}});
 assert.ok((await decode(call)).error);
 const notice=await send({jsonrpc:"2.0",method:"notifications/initialized"});
 assert.equal(notice.status,202);
 assert.equal((await send('{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/list"}')).status,400);
 assert.equal((await send(initialize,env,"wrong")).status,401);
 assert.equal((await send(initialize)).status,429);
 assert.equal((await send(initialize,{...env,PMCP_AUTH_ACCEPTANCE_UNTIL:String(Date.now()-1)})).status,503);
});
