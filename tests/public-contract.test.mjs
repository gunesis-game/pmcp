import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeTools} from "../src/tools/KnowledgeTools.ts";
import {ToolBoundary} from "../src/tools/ToolBoundary.ts";
import {RateLimiter} from "../src/security/RateLimiter.ts";

const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
function fixture(){
 const db=new DatabaseSync(":memory:");db.exec(schema);
 const identity={principal:"acceptance",scopes:["pmcp:read","pmcp:write"]};
 const boundary=new ToolBoundary(new KnowledgeTools(new SqliteKnowledgeDatabase(db)).handlersFor(identity),{...identity,limiter:new RateLimiter()});
 const call=async(name,args,code)=>{
  const result=await boundary.callTool(name,args);
  assert.equal(result.content.length,1);
  assert.equal(result.content[0].type,"text");
  const markdown=result.content[0].text;
  if(code){assert.equal(result.isError,true);assert.ok(markdown.startsWith("# Error: "+code+"\n"),markdown);}
  else assert.equal(result.isError,undefined,markdown);
  return markdown;
 };
 return {db,call,changes:()=>db.prepare("SELECT total_changes() AS n").get().n};
}
const initial="# Collection: auth\nContexts: oauth\n\n## Section: login\n\nLogin.\n\n## Section: signup\n\nSignup.\n\n## Context: oauth\n\nBackground.\n";
test("public contract: unchanged round trips and partial replacement protection",async()=>{
 const {db,call,changes}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:initial});
  const revision=/^# Written: auth@([^\n]+)/.exec(created)[1];
  const full=await call("get_knowledge",{references:["auth"]});
  const partial=await call("get_knowledge",{references:["auth#section/login"]});
  const before=changes();
  for(const operation of ["update","replace"]){
   assert.equal(await call("write_knowledge",{operation,markdown:full}),"# Unchanged\n- auth@"+revision+"\n");
  }
  await call("write_knowledge",{operation:"replace",markdown:partial},"VALIDATION_FAILED");
  assert.equal(await call("write_knowledge",{operation:"update",markdown:partial}),"# Unchanged\n- auth@"+revision+"\n");
  const overview=await call("get_knowledge",{references:["auth"],overview:true});
  const failure=await call("write_knowledge",{operation:"update",markdown:overview},"VALIDATION_FAILED");
  assert.match(failure,/Extract one editable # Collection:/);
  assert.equal(changes(),before);
  assert.equal(await call("get_knowledge",{references:["auth"]}),full);
 }finally{db.close();}
});
test("public contract: fork suggestion can be submitted and historical reads stay exact",async()=>{
 const {db,call}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:initial});
  const old=/auth#context\/oauth@([^ ]+) —/.exec(created)[1];
  const original=await call("get_knowledge",{references:["auth#section/login"]});
  const fork=await call("write_knowledge",{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+old+"\n\nNew background.\n"});
  assert.match(fork,/## Forked/);
  const next=/auth#context\/oauth@([^ ]+) —/.exec(fork)[1];
  const snippets=[...fork.matchAll(/```markdown\n([\s\S]*?)```/g)].map(m=>m[1]);
  const snippet=snippets.find(value=>value.includes("## Section: login@"));
  assert.ok(snippet);
  await call("write_knowledge",{operation:"update",markdown:snippet});
  const login=await call("get_knowledge",{references:["auth#section/login"]});
  const signup=await call("get_knowledge",{references:["auth#section/signup"]});
  assert.ok(login.includes("oauth@"+next));
  assert.ok(signup.includes("oauth@"+old));
  assert.match(login,/Login\./);
  const oldSection=/## Section: login@([^\n]+)/.exec(original)[1];
  const historical=await call("get_knowledge",{references:["auth#section/login@"+oldSection]});
  assert.ok(historical.includes("oauth@"+old));
  await call("get_knowledge",{references:["auth#section/login@missing"]},"REVISION_UNAVAILABLE");
 }finally{db.close();}
});

test("public receipt matches committed collection, changed pins, byte counts and removal",async()=>{
 const {db,call}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:initial});
  const full=await call("get_knowledge",{references:["auth"]});
  const revision=/^# Collection: auth@([^\n]+)/.exec(full)[1];
  assert.equal(created.split("\n")[0],"# Written: auth@"+revision);
  for(const [kind,name,payload] of [["Section","login","Login."],["Section","signup","Signup."],["Context","oauth","Background."]]){
   const pin=new RegExp("## "+kind+": "+name+"@([^\\n]+)").exec(full)[1];
   assert.ok(created.includes("- auth#"+kind.toLowerCase()+"/"+name+"@"+pin+" — "+Buffer.byteLength(payload)+" bytes"),created);
  }
  const removed="auth#section/signup@"+/## Section: signup@([^\n]+)/.exec(full)[1];
  const result=await call("write_knowledge",{operation:"update",collection:"auth@"+revision,remove:[removed]});
  assert.ok(result.includes("## Removed\n- "+removed+"\n"),result);
  const next=await call("get_knowledge",{references:["auth"]});
  assert.doesNotMatch(next,/## Section: signup@/);
  assert.equal(result.split("\n")[0],next.split("\n")[0].replace("# Collection:","# Written:"));
 }finally{db.close();}
});
test("public oversized acknowledgement rejection leaves no publication",async()=>{
 const {db,call,changes}=fixture();
 try{
  const name="a".repeat(900);
  const markdown="# Collection: large\n\n"+Array.from({length:80},(_,i)=>"## Context: "+name+"-"+i+"\n\nShared.\n").join("\n");
  const before=changes();
  await call("write_knowledge",{operation:"create",markdown},"RESOURCE_LIMIT");
  assert.equal(changes(),before);
  assert.equal(db.prepare("SELECT count(*) AS n FROM collections").get().n,0);
 }finally{db.close();}
});

test("public stale removal and oversized reused payload leave publication unchanged",async()=>{
 const {db,call,changes}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:initial+"\n## Context: large\n\n"+"é".repeat(1025)+"\n"});
  const revision=/^# Written: auth@([^\n]+)/.exec(created)[1];
  const large=/auth#context\/large@([^ ]+) —/.exec(created)[1];
  const before=changes();
  const conflict=await call("write_knowledge",{operation:"update",collection:"auth@"+revision,remove:["auth#section/login@wrong"]},"CONFLICT");
  assert.match(conflict,/Retrieve auth#section\/login@/);
  const invalid=await call("write_knowledge",{operation:"update",markdown:"# Collection: auth\n\n## Section: oversized\nContexts: oauth\nSame text as: auth#context/large@"+large+"\n"},"VALIDATION_FAILED");
  assert.match(invalid,/Actual: 2050 bytes\. Limit: 2048 bytes/);
  assert.equal(changes(),before);
 }finally{db.close();}
});

test("shared information renders once with exact pins and round trips unchanged",async()=>{
 const {db,call,changes}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:initial.replace("Signup.","Login.").replace("Background.","Login.")});
  const revision=/^# Written: auth@([^\n]+)/.exec(created)[1];
  const full=await call("get_knowledge",{references:["auth"]});
  const source="auth#section/login@"+/## Section: login@([^\n]+)/.exec(full)[1];
  assert.equal(full.split("\n").filter(line=>line==="Login.").length,1);
  assert.equal(full.split("\n").filter(line=>line==="Same text as: "+source).length,2);
  const before=changes();
  for(const operation of ["update","replace"])assert.equal(await call("write_knowledge",{operation,markdown:full}),"# Unchanged\n- auth@"+revision+"\n");
  assert.equal(changes(),before);
  const held=await call("get_knowledge",{references:["auth"],known:[source]});
  assert.match(held,/Already held: true/);
  assert.ok(!held.includes("Same text as: "+source));
  assert.equal(held.split("\n").filter(line=>line==="Login.").length,1);
 }finally{db.close();}
});

test("initial-release policy: empty collections and retained exact revisions",async()=>{
 const {db,call,changes}=fixture();
 try{
  const created=await call("write_knowledge",{operation:"create",markdown:"# Collection: empty\n"});
  const first=/^# Written: empty@([^\n]+)/.exec(created)[1];
  const full=await call("get_knowledge",{references:["empty"]});
  assert.equal(full,"# Collection: empty@"+first+"\nSelection: all\n");
  const before=changes();
  assert.equal(await call("write_knowledge",{operation:"replace",markdown:full}),"# Unchanged\n- empty@"+first+"\n");
  assert.equal(changes(),before);
  const added=await call("write_knowledge",{operation:"update",markdown:initial.replace("auth","empty")});
  const revision=/^# Written: empty@([^\n]+)/.exec(added)[1];
  const populated=await call("get_knowledge",{references:["empty"]});
  const pins=["login","signup"].map(name=>"empty#section/"+name+"@"+new RegExp("## Section: "+name+"@([^\\n]+)").exec(populated)[1]);
  await call("write_knowledge",{operation:"replace",markdown:"# Collection: empty@"+revision+"\nSelection: all\n"},"VALIDATION_FAILED");
  await call("write_knowledge",{operation:"update",collection:"empty@"+revision,remove:pins});
  const current=await call("get_knowledge",{references:["empty"]});
  assert.doesNotMatch(current,/## Section:/);
  assert.match(current,/## Context: oauth@/);
  assert.equal(await call("get_knowledge",{references:["empty@"+first]}),full);
  assert.equal(await call("get_knowledge",{references:["empty@"+revision]}),populated);
  assert.match(await call("get_knowledge",{references:[pins[0]]}),/Login\./);
 }finally{db.close();}
});
