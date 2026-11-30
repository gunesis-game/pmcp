// Inspect the exact frozen dependency using only synthetic credentials.
// No network access: the fetch interceptor records SDK intent and rejects unknown calls.
import assert from "node:assert/strict";
import {Session} from "@tursodatabase/serverless";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
let directory=dirname(fileURLToPath(import.meta.resolve("@tursodatabase/serverless")));
let manifest;
for(let n=0;n<8;n++){
 try{const candidate=JSON.parse(await readFile(join(directory,"package.json"),"utf8"));if(candidate.name==="@tursodatabase/serverless"){manifest=candidate;break;}}catch{}
 directory=dirname(directory);
}
assert.equal(manifest?.version,"1.4.1");
// Inspect the installed public declarations and actual ESM transport call sites,
// rather than infer package capabilities from a moving upstream branch.
const declarations=await readFile(join(directory,manifest.types),"utf8");
const runtime=await readFile(fileURLToPath(import.meta.resolve("@tursodatabase/serverless")),"utf8");
const sessionConfig=declarations.match(/(?:interface|type)\s+SessionConfig\b[^\{]*\{[\s\S]*?^\}/m)?.[0];
assert.ok(sessionConfig,"Installed SessionConfig declaration unavailable.");
console.log("Installed public SessionConfig:\n"+sessionConfig);
const transportLines=runtime.split("\n").filter(line=>/\bfetch\s*\(|\bfetch\s*:|\.fetch\b|\bredirect\s*:/.test(line));
assert.ok(transportLines.length,"Installed transport call sites unavailable.");
console.log("Installed ESM transport call sites:\n"+transportLines.join("\n"));
const original=globalThis.fetch;
const calls=[];
let phase="pipeline";
globalThis.fetch=async(input,options)=>{
 const request=new Request(input,options);
 const payload=await request.json();
 calls.push({url:request.url,redirect:request.redirect,method:request.method,syntheticCredential:request.headers.get("authorization")==="Bearer synthetic"});
 if(phase==="pipeline"){
  assert.equal(request.url,"https://db.example/v3/pipeline");
  phase="cursor";
  return Response.json({baton:"fixture",base_url:"https://alternate.example",results:[{type:"ok",response:{type:"sequence"}},{type:"ok",response:{type:"get_autocommit",is_autocommit:false}}]});
 }
 if(phase==="cursor"){
  phase="close";
  const entries=[{baton:"fixture",base_url:"https://third.example"},{type:"step_begin",step:0,cols:[{name:"value",decltype:"INTEGER"}]},{type:"row",row:[{type:"integer",value:"1"}]},{type:"step_end",step:0,affected_row_count:0}];
  return new Response(entries.map(e=>JSON.stringify(e)).join("\n")+"\n");
 }
 assert.equal(phase,"close");phase="done";
 assert.ok(payload.requests.some(r=>r.type==="close"));
 return Response.json({baton:null,base_url:null,results:[{type:"ok",response:{type:"close"}}]});
};
try{
 const session=new Session({url:"https://db.example",authToken:"synthetic",defaultQueryTimeout:5000});
 await session.sequence("BEGIN");
 assert.equal(session.inTransaction,true);
 const result=await session.execute("SELECT 1 AS value",[]);
 assert.equal(result.rows[0].value,1);
 await session.close();
 assert.equal(phase,"done");
 assert.equal(calls.length,3);
 console.log("Pinned Turso SDK transport audit (synthetic fetch, no network): "+JSON.stringify({version:manifest.version,calls}));
 // Report observed behaviour rather than encode an unsafe behaviour as a requirement.
 console.log("SDK destination policy: "+JSON.stringify({redirectFollowing:calls.some(c=>c.redirect==="follow"),destinationChanged:calls.some(c=>new URL(c.url).origin!=="https://db.example"),credentialOnChangedDestination:calls.some(c=>new URL(c.url).origin!=="https://db.example"&&c.syntheticCredential)}));
}finally{globalThis.fetch=original;}
