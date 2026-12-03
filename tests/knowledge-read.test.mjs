import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeStore} from "../src/storage/KnowledgeStore.ts";
import {ItemReader} from "../src/markdown/ItemReader.ts";

const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
const identity={principal:"owner",scopes:["pmcp:read","pmcp:write"]};
async function fixture(){
 const db=new DatabaseSync(":memory:");
 const adapter=new SqliteKnowledgeDatabase(db);
 db.exec(schema);
 const write=new KnowledgeStore(adapter),read=new KnowledgeStore(adapter);
 const ext=await write.write(identity,{operation:"create",markdown:"# Collection: external\n\n## Context: shared\n\nBackground.\n"});
 const context=ext.changed[0];
 const created=await write.write(identity,{operation:"create",markdown:"# Collection: auth\n\n## Section: login\nContexts: external#context/shared@"+context.revision+"\nRules: pkce\n\nUse OAuth.\n\n## Rule: pkce\nSchema: default-v1\nSeverity: required\nCondition: Public clients\n\nUse PKCE.\n"});
 return {db,write,read,created,context};
}
test("authorized retrieval includes exact external dependencies and round trips unchanged",async()=>{
 const {db,write,read,created,context}=await fixture();
 try{
  const before=db.prepare("SELECT total_changes() AS n").get().n;
  const markdown=await read.read(identity,{references:["auth"]});
  assert.match(markdown,/# Dependencies \(read-only\)/);
  assert.ok(markdown.includes("external#context/shared@"+context.revision));
  const decoded=new ItemReader().read(markdown);
  assert.equal(decoded.items.length,3);
  const result=await write.write(identity,{operation:"update",markdown});
  assert.equal(result.unchanged,true);
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  assert.equal(await read.read(identity,{references:["auth"],known:["auth@"+created.revision]}),"# Unchanged\n- auth@"+created.revision+"\n");
 }finally{db.close();}
});
test("all read-scoped principals can access shared knowledge; missing read scope denies known requests",async()=>{
 const {db,read,created}=await fixture();
 try{
  assert.match(await read.read({principal:"different-reader",scopes:["pmcp:read"]},{references:["auth"]}),/Background/);
  await assert.rejects(read.read({principal:"owner",scopes:[]},{references:["auth"],known:["auth@"+created.revision]}),/NOT_FOUND/);
  await assert.rejects(read.read({principal:"owner",scopes:["pmcp:write"]},{references:["auth"]}),/NOT_FOUND/);
 }finally{db.close();}
});
test("historical collection retrieval and bounded complete responses",async()=>{
 const {db,read,write,created}=await fixture();
 try{
  const section=created.changed.find(p=>p.kind==="section");
  await write.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Section: login@"+section.revision+"\n\n"+"x".repeat(1800)+"\n"});
  assert.match(await read.read(identity,{references:["auth@"+created.revision]}),/Use OAuth/);
  await assert.rejects(read.read(identity,{references:["auth"],max_bytes:1024}),/RESPONSE_LIMIT/);
  assert.match(await read.read(identity,{references:["auth"],overview:true}),/# Overview:/);
  await assert.rejects(read.read(identity,{references:["auth#section/login"],overview:true}),/INVALID_REQUEST/);
 }finally{db.close();}
});

test("exact known section possession covers its verified dependency pins in a mixed read",async()=>{
 const {db,write,read,created,context}=await fixture();
 try{
  const section=created.changed.find(p=>p.kind==="section");
  const rule=created.changed.find(p=>p.kind==="rule");
  await write.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Section: signup\nContexts: external#context/shared@"+context.revision+"\nRules: pkce@"+rule.revision+"\n\nSignup.\n"});
  const result=await read.read(identity,{references:["auth#section/login","auth#section/signup"],known:["auth#section/login@"+section.revision]});
  assert.match(result,/# Unchanged/);
  assert.match(result,/Signup\./);
  assert.doesNotMatch(result,/Background\.|Use PKCE\./);
  assert.equal(result.match(/Already held: true/g).length,2);
  const unknown=await read.read(identity,{references:["auth#section/signup"],known:["auth#section/login@missing"]});
  assert.match(unknown,/Background\./);
  assert.match(unknown,/Use PKCE\./);
 }finally{db.close();}
});

test("custom schema rules preserve exact schema identity and payload through canonical reads and writes",async()=>{
 const {db,write,read}=await fixture();
 try{
  const schema=JSON.stringify({type:"object",properties:{directive:{type:"string"}},required:["directive"],additionalProperties:false});
  const payload=JSON.stringify({directive:"Review café 日本語"});
  const created=await write.write(identity,{operation:"create",markdown:[
   "# Collection: custom","Contexts: framing","","## Section: a","","First.","","## Section: b","","Second.","",
   "## Context: framing","Rules: custom-rule","","Shared framing.","","## Rule: custom-rule","Schema: inline","",
   "```pmcp-schema",schema,"```","","```json",payload,"```",""
  ].join("\n")});
  const rule=created.changed.find(p=>p.kind==="rule");
  const exact="custom#rule/custom-rule@"+rule.revision;
  const full=await read.read(identity,{references:["custom"]});
  assert.ok(full.includes("Schema: "+exact));
  assert.ok(full.includes(payload));
  assert.doesNotMatch(full,/pmcp-schema/);
  assert.equal(full.match(/## Rule: /g).length,1);
  const before=db.prepare("SELECT total_changes() AS n").get().n;
  for(const operation of ["update","replace"]){
   assert.equal((await write.write(identity,{operation,markdown:full})).unchanged,true);
  }
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  const edited=full.replace(payload,JSON.stringify({directive:42}));
  await assert.rejects(write.write(identity,{operation:"update",markdown:edited}),error=>error.code==="VALIDATION_FAILED");
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  const external=await write.write(identity,{operation:"create",markdown:"# Collection: consumer\n\n## Rule: reused\nSchema: "+exact+"\n\n```json\n"+payload+"\n```\n"});
  assert.equal(external.changed.length,1);
  const retrieved=await read.read(identity,{references:["consumer"]});
  assert.ok(retrieved.includes("Schema: consumer#rule/reused@"+external.changed[0].revision));
  assert.equal((await write.write(identity,{operation:"update",markdown:retrieved})).unchanged,true);
 }finally{db.close();}
});

test("retrieval enforces exact UTF-8 byte boundaries without truncation",async()=>{
 const {db,write,read}=await fixture();
 try{
  await write.write(identity,{operation:"create",markdown:"# Collection: unicode\n\n## Context: detail\n\n"+"日本語 café 😀 ".repeat(100).trimEnd()+"\n"});
  const references=["unicode#context/detail"];
  const full=await read.read(identity,{references});
  const bytes=Buffer.byteLength(full,"utf8");
  assert.ok(bytes>1024);
  assert.ok(bytes>full.length);
  assert.equal(await read.read(identity,{references,max_bytes:bytes}),full);
  await assert.rejects(read.read(identity,{references,max_bytes:bytes-1}),{code:"RESPONSE_LIMIT"});
 }finally{db.close();}
});

test("batch retrieval emits shared exact dependencies once and preserves local definitions",async()=>{
 const {db,write,read,context}=await fixture();
 try{
  const pin="external#context/shared@"+context.revision;
  await write.write(identity,{operation:"create",markdown:"# Collection: consumer\n\n## Section: signup\nContexts: "+pin+"\n\nSignup.\n"});
  const a="auth#section/login",b="consumer#section/signup",c="external#context/shared";
  const split=markdown=>markdown.trimEnd().split(/\n\n(?=# Collection: )/).map(block=>block+"\n");
  const parse=markdown=>split(markdown).map(block=>new ItemReader().read(block));
  for(const references of [[a,b],[b,a],[a,b,c],[c,b,a]]){
   const output=await read.read(identity,{references});
   const docs=parse(output);
   assert.equal(docs.length,references.length);
   assert.equal(output.match(/Background\./g)?.length,1);
   for(const doc of docs.filter(d=>!d.collection.startsWith("external@")))
    assert.equal(doc.items.find(i=>i.kind==="section").metadata.contexts,pin);
   if(references.includes(c)){
    assert.equal(docs.flatMap(d=>d.items).filter(i=>i.dependency&&i.reference===pin).length,0);
    assert.equal(docs.find(d=>d.collection.startsWith("external@")).items[0].reference,"shared@"+context.revision);
   }else{
    assert.equal(docs.flatMap(d=>d.items).filter(i=>i.dependency&&i.reference===pin).length,1);
   }
   const before=db.prepare("SELECT total_changes() AS n").get().n;
   for(const markdown of split(output))assert.equal((await write.write(identity,{operation:"update",markdown})).unchanged,true);
   assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  }
  for(const reference of [a,b])assert.ok((await read.read(identity,{references:[reference]})).includes("Background."));
  const batch=await read.read(identity,{references:[a,b]});
  const bytes=Buffer.byteLength(batch,"utf8");
  assert.ok(bytes<Buffer.byteLength(await read.read(identity,{references:[a]}),"utf8")+Buffer.byteLength(await read.read(identity,{references:[b]}),"utf8"));
  const next=await write.write(identity,{operation:"update",markdown:"# Collection: external\n\n## Context: shared@"+context.revision+"\n\nNew background.\n"});
  const historical=await read.read(identity,{references:[a,b,c+"@"+context.revision,c+"@"+next.changed[0].revision]});
  assert.equal(historical.match(/Background\./g)?.length,1);
  assert.equal(historical.match(/New background\./g)?.length,1);
  assert.ok(historical.includes(pin));
 }finally{db.close();}
});

test("batch deduplicates distinct exact payloads across collection boundaries",async()=>{
 const {db,write,read}=await fixture();
 try{
  const other=await write.write(identity,{operation:"create",markdown:"# Collection: other\n\n## Context: distinct\n\nBackground.\n"});
  const a="external#context/shared",b="other#context/distinct";
  for(const references of [[a,b],[b,a]]){
   const first=await read.read(identity,{references:[references[0]]});
   const source=references[0]+"@"+/## Context: [^@\n]+@([^\n]+)/.exec(first)[1];
   const batch=await read.read(identity,{references});
   assert.equal(batch.match(/Background\./g)?.length,1);
   assert.ok(batch.includes("Same text as: "+source));
   const before=db.prepare("SELECT total_changes() AS n").get().n;
   for(const block of batch.trimEnd().split(/\n\n(?=# Collection: )/))assert.equal((await write.write(identity,{operation:"update",markdown:block+"\n"})).unchanged,true);
   assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  }
  assert.match(await read.read(identity,{references:[b]}),/Background\./);
  const held=await read.read(identity,{references:[a,b],known:[b+"@"+other.changed[0].revision]});
  assert.match(held,/Background\./);
 }finally{db.close();}
});
