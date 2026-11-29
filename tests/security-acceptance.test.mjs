import assert from "node:assert/strict";
import {test} from "node:test";
import {request} from "node:http";
import {DatabaseSync} from "node:sqlite";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {PmcpApplication} from "../src/application/PmcpApplication.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {DatabaseConsumptionBudget} from "../src/storage/DatabaseConsumptionBudget.ts";

test("signed OAuth credentials enforce authorization and atomic publication through the real HTTP application",async t=>{
 const issuer="https://auth.example",resource="https://pmcp.example/mcp";
 const {publicKey,privateKey}=await generateKeyPair("ES256");
 const jwk={...await exportJWK(publicKey),kid:"acceptance",alg:"ES256",use:"sig"};
 const now=Math.floor(Date.now()/1000);
 const sign=(scope,extra={})=>new SignJWT({iss:issuer,aud:resource,sub:"acceptance",client_id:"client",jti:crypto.randomUUID(),scope,iat:now,exp:now+300,...extra})
  .setProtectedHeader({alg:"ES256",kid:"acceptance",typ:"at+jwt"}).sign(privateKey);
 const reader=await sign("pmcp:read"),writer=await sign("pmcp:write"),both=await sign("pmcp:read pmcp:write");
 const wrongAudience=await sign("pmcp:read pmcp:write",{aud:"https://other.example"});
 const revoked=new Set();
 let checks=0,keys=0,outage=false;
 t.mock.method(globalThis,"fetch",async(url,options)=>{
  if(String(url)===issuer+"/keys"){keys++;return Response.json({keys:[jwk]});}
  assert.equal(String(url),issuer+"/introspect");
  checks++;
  if(outage)return new Response("private provider failure",{status:503});
  return Response.json({active:!revoked.has(options.body.get("token"))});
 });
 const db=new DatabaseSync(":memory:");
 let listener;
 try{
  const started=await PmcpApplication.listen({database:new SqliteKnowledgeDatabase(db),resource,issuer,jwksUri:issuer+"/keys",
   introspection:{endpoint:issuer+"/introspect",clientId:"client",clientSecret:"secret"},origins:["https://trusted.example"],
   consumption:new DatabaseConsumptionBudget({transactions:20,statements:10000,returnedRows:10000,affectedRows:1000,bytes:4194304})},0);
  listener=started.listener;
  const changes=()=>db.prepare("SELECT total_changes() AS n").get().n;
  let id=0;
  const send=(body,token,headers={})=>new Promise((resolve,reject)=>{
   const req=request({hostname:"127.0.0.1",port:started.port,path:"/mcp",method:"POST",headers:{
    Host:"pmcp.example","Content-Type":"application/json","Content-Length":Buffer.byteLength(body),
    Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25",
    ...(token?{Authorization:"Bearer "+token}:{}),...headers}},res=>{
    let text="";res.setEncoding("utf8");res.on("data",chunk=>text+=chunk);res.on("error",reject);
    res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text}));
   });
   req.on("error",reject);req.setTimeout(5000,()=>req.destroy(new Error("Acceptance request timed out")));req.end(body);
  });
  const body=(name,args)=>JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name,arguments:args}});
  const call=async(token,name,args,code)=>{
   const response=await send(body(name,args),token);
   assert.equal(response.status,200,response.text);
   assert.equal(response.headers["cache-control"],"no-store");
   const message=JSON.parse(response.headers["content-type"].includes("text/event-stream")?response.text.split("\n").find(line=>line.startsWith("data: ")).slice(6):response.text);
   assert.equal(message.id,id);
   assert.equal(message.error,undefined,response.text);
   assert.equal(message.result.content.length,1);
   assert.equal(message.result.content[0].type,"text");
   assert.equal(message.result.structuredContent,undefined);
   const markdown=message.result.content[0].text;
   if(code){assert.equal(message.result.isError,true);assert.ok(markdown.startsWith("# Error: "+code+"\n"),markdown);}
   else assert.equal(message.result.isError,undefined,markdown);
   return markdown;
  };
  const args={operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nLogin café.\n\n## Context: oauth\n\nBackground.\n"};
  const before=changes();
  assert.equal((await send(body("write_knowledge",args))).status,401);
  assert.equal((await send(body("write_knowledge",args),wrongAudience)).status,401);
  assert.equal((await send(body("write_knowledge",args),both,{Host:"untrusted.example"})).status,403);
  assert.equal((await send(body("write_knowledge",args),both,{Origin:"https://untrusted.example"})).status,403);
  assert.equal(checks,0);
  await call(reader,"write_knowledge",args,"FORBIDDEN");
  await call(writer,"get_knowledge",{references:["auth"]},"FORBIDDEN");
  assert.equal((await send('{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/list"}',both)).status,400);
  assert.equal(changes(),before);
  const written=await call(writer,"write_knowledge",args);
  const full=await call(reader,"get_knowledge",{references:["auth"]});
  const revision=db.prepare("SELECT revision FROM collection_heads WHERE collection='auth'").get().revision;
  assert.ok(written.startsWith("# Written: auth@"+revision+"\n"),written);
  assert.ok(full.startsWith("# Collection: auth@"+revision+"\n"),full);
  assert.match(full,/Login café\./);
  const published=changes();
  assert.equal(await call(both,"write_knowledge",{operation:"update",markdown:full}),"# Unchanged\n- auth@"+revision+"\n");
  assert.equal(changes(),published);
  revoked.add(both);
  const previousChecks=checks;
  assert.equal((await send(body("write_knowledge",{operation:"create",markdown:args.markdown.replace("auth","other")}),both)).status,401);
  assert.equal(checks,previousChecks+1);
  outage=true;
  const unavailable=await send(body("get_knowledge",{references:["auth"]}),reader);
  assert.equal(unavailable.status,503,unavailable.text);
  assert.doesNotMatch(unavailable.text,/private provider failure|Login café/);
  const outageChecks=checks;
  assert.equal((await send(body("get_knowledge",{references:["auth"]}),reader)).status,503);
  assert.equal(checks,outageChecks);
  assert.equal(changes(),published);
  assert.equal(keys,1);
 }finally{await listener?.close();db.close();}
});
