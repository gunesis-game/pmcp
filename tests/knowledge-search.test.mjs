import {KnowledgeSearchRows} from "../src/storage/KnowledgeSearchRows.ts";
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeStore} from "../src/storage/KnowledgeStore.ts";
import {SearchCursor} from "../src/knowledge/SearchCursor.ts";
const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
const identity={principal:"owner",scopes:["pmcp:read","pmcp:write"]};
async function fixture(){
 const db=new DatabaseSync(":memory:"),adapter=new SqliteKnowledgeDatabase(db);
 db.exec(schema);
 const writer=new KnowledgeStore(adapter);
 const created=await writer.write(identity,{operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nOAuth login.\n\n## Section: signup\n\nOAuth signup.\n\n## Context: oauth\n\nBackground.\n"});
 await writer.write(identity,{operation:"create",markdown:"# Collection: private\n\n## Context: secret\n\nOAuth secret.\n"});
 return {db,search:new KnowledgeStore(adapter),created};
}
test("shared discovery, cursor filters and independent scope gates",async()=>{
 const {db,search}=await fixture();
 try{
  const first=await search.search(identity,{query:"OAuth",kinds:["section"],limit:1});
  assert.match(first,/auth#section\/login/);
  const cursor=/Next: (\S+)/.exec(first)[1];
  await assert.rejects(search.search(identity,{cursor,query:"changed"}),/INVALID_REQUEST/);
  const second=await search.search(identity,{cursor});
  assert.match(second,/auth#section\/signup/);
  assert.doesNotMatch(second,/Next:/);
  assert.match(await search.search({principal:"different-reader",scopes:["pmcp:read"]},{query:"secret"}),/private#context\/secret/);
  await assert.rejects(search.search({principal:"owner",scopes:["pmcp:write"]},{cursor}),/NOT_FOUND/);
 }finally{db.close();}
});
test("usage pins identify complete direct associations",async()=>{
 const {db,search,created}=await fixture();
 try{
  const pin=created.changed.find(x=>x.kind==="context");
  const result=await search.search(identity,{where_used:"auth#context/oauth@"+pin.revision,kinds:["section"]});
  assert.match(result,/Used by: auth#section\/login/);
  assert.match(result,/Used by: auth#section\/signup/);
  assert.match(result,/Keep text: true/);
  assert.ok(result.includes("Contexts: auth#context/oauth@"+pin.revision));
  assert.match(await search.search(identity,{where_used:"auth#context/oauth@missing",kinds:["section"]}),/No results/);
 }finally{db.close();}
});
test("cursor expiry, caller binding and set-equivalent filters",()=>{
 let now=0;
 const cursors=new SearchCursor(2,()=>now);
 const token=cursors.issue("a",{kinds:["context","rule"],limit:10},{collection:"a",kind:"context",name:"c"});
 assert.equal(cursors.resume("a",token,{kinds:["rule","context"]}).filters.limit,10);
 assert.throws(()=>cursors.resume("b",token,{}),/INVALID_REQUEST/);
 now=300000;
 assert.throws(()=>cursors.resume("a",token,{}),/INVALID_REQUEST/);
});

test("usage includes affected collections and distinguishes simultaneous direct and inherited rules",async()=>{
 const {db,search}=await fixture();
 try{
  await search.write(identity,{operation:"create",markdown:"# Collection: mixed\n\n## Section: login\nContexts: framing\nRules: policy\n\nLogin.\n\n## Context: framing\nRules: policy\n\nFraming.\n\n## Rule: policy\nSchema: default-v1\nSeverity: required\nCondition: Login\n\nReview.\n"});
  const result=await search.search(identity,{where_used:"mixed#rule/policy",scope:["mixed"]});
  assert.match(result,/## Used by: mixed@/);
  assert.match(result,/## Used by: mixed#section\/login@/);
  assert.match(result,/Inherited use through context: mixed#context\/framing@/);
  assert.match(result,/Rules: mixed#rule\/policy@/);
  const unrelated=await search.search(identity,{where_used:"private#context/secret",kinds:["collection"]});
  assert.match(unrelated,/No results/);
 }finally{db.close();}
});

test("candidate paging preserves global keyset order and loads only selected payloads",async()=>{
 const {db,search}=await fixture();
 try{
  await search.write(identity,{operation:"create",markdown:"# Collection: aa\n\n## Context: a\n\nFirst.\n\n## Context: b\n\nSecond.\n"});
  const adapter=new SqliteKnowledgeDatabase(db);
  const seen=[];
  await adapter.transaction(async tx=>{
   const rows=new KnowledgeSearchRows({
    async query(sql,args){const result=await tx.query(sql,args);seen.push({sql,args,count:result.length});return result;},
    execute:(sql,args)=>tx.execute(sql,args)
   });
   const expected=["aa:collection:","aa:context:a","aa:context:b","auth:collection:","auth:context:oauth","auth:section:login","auth:section:signup","private:collection:","private:context:secret"];
   const all=[];let after;
   for(let i=0;i<6;i++){
    const page=await rows.candidates({},after,2);
    all.push(...page.map(row=>[row.collection,row.kind,row.name].join(":")));
    if(!page.length)break;
    after=page.at(-1);
   }
   assert.deepEqual(all,expected);
   const scoped=await rows.candidates({scope:["auth"],kinds:["section","context"]},undefined,2);
   assert.deepEqual(scoped.map(row=>[row.kind,row.name,row.payload]),[["context","oauth","Background."],["section","login","OAuth login."]]);
  },undefined,"read");
  assert.ok(seen.filter(x=>x.sql.startsWith("WITH requested")).every(x=>x.args.length<=6&&x.count<=2));
  assert.ok(seen.filter(x=>!x.sql.startsWith("WITH requested")).every(x=>!x.sql.includes("JOIN content")&&x.count<=2));
 }finally{db.close();}
});

test("reverse usage discovery finds historical inherited pins without unrelated candidate pages",async()=>{
 const {db,search}=await fixture();
 try{
  const first=await search.write(identity,{operation:"create",markdown:"# Collection: policy\n\n## Rule: check\nSchema: default-v1\nSeverity: required\nCondition: Login\n\nReview.\n\n## Context: framing\nRules: check\n\nFrame.\n"});
  const rule=first.changed.find(p=>p.kind==="rule"),context=first.changed.find(p=>p.kind==="context");
  await search.write(identity,{operation:"create",markdown:"# Collection: zz\n\n## Section: login\nContexts: policy#context/framing@"+context.revision+"\n\nLogin.\n"});
  await search.write(identity,{operation:"update",markdown:"# Collection: policy\n\n## Context: framing@"+context.revision+"\nRules: none\n\nNew frame.\n"});
  const result=await search.search(identity,{where_used:"policy#rule/check@"+rule.revision,limit:1});
  assert.match(result,/## Used by: zz@/);
  assert.doesNotMatch(result,/## Used by: policy@/);
  const cursor=/Next: (\S+)/.exec(result)[1];
  const next=await search.search(identity,{cursor});
  assert.match(next,/## Used by: zz#section\/login@/);
  assert.ok(next.includes("Inherited use through context: policy#context/framing@"+context.revision));
  assert.doesNotMatch(next,/Next:/);
  const adapter=new SqliteKnowledgeDatabase(db);
  await adapter.transaction(async tx=>{
   const calls=[];
   const rows=new KnowledgeSearchRows({async query(sql,args){calls.push(sql);return tx.query(sql,args);},execute:(sql,args)=>tx.execute(sql,args)});
   const page=await rows.candidates({where_used:"policy#rule/check",kinds:["section"],scope:["zz"]},undefined,129);
   assert.deepEqual(page.map(p=>[p.collection,p.kind,p.name]),[["zz","section","login"]]);
   assert.equal(calls.length,1);
   assert.match(calls[0],/context_rule_pins/);
   assert.doesNotMatch(calls[0],/JOIN content/);
  },undefined,"read");
 }finally{db.close();}
});

test("actual candidate SQL uses existing reverse indexes and exact payload identity lookups",async()=>{
 const {db,search,created}=await fixture();
 try{
  const context=created.changed.find(p=>p.kind==="context");
  await search.write(identity,{operation:"create",markdown:"# Collection: rules\n\n## Rule: policy\nSchema: default-v1\nSeverity: required\nCondition: Login\n\nReview.\n\n## Context: framing\nRules: policy\n\nFrame.\n\n## Section: login\nContexts: framing\nRules: policy\n\nLogin.\n"});
  const adapter=new SqliteKnowledgeDatabase(db);
  await adapter.transaction(async tx=>{
   const plans=[];
   const rows=new KnowledgeSearchRows({
    async query(sql,args){
     const plan=await tx.query("EXPLAIN QUERY PLAN "+sql,args);
     plans.push({sql,details:plan.map(row=>String(row.detail))});
     return tx.query(sql,args);
    },
    execute:(sql,args)=>tx.execute(sql,args)
   });
   const contexts=await rows.candidates({where_used:"auth#context/oauth@"+context.revision,kinds:["section"]},undefined,10);
   assert.equal(contexts.length,2);
   assert.ok(plans[0].details.some(detail=>/SEARCH .*section_context_usage/.test(detail)),plans[0].details.join("\n"));
   plans.length=0;
   const rules=await rows.candidates({where_used:"rules#rule/policy",kinds:["section","context"]},undefined,10);
   assert.equal(rules.length,2);
   for(const index of ["section_rule_usage","context_rule_usage","section_context_usage"])
    assert.ok(plans[0].details.some(detail=>detail.includes("SEARCH ")&&detail.includes(index)),plans[0].details.join("\n"));
   plans.length=0;
   const page=await rows.candidates({scope:["auth"],kinds:["section"]},undefined,10);
   assert.equal(page.length,2);
   const identities=plans.find(plan=>!plan.sql.startsWith("WITH requested"));
   const payloads=plans.find(plan=>plan.sql.startsWith("WITH requested"));
   assert.ok(identities.details.some(detail=>/SEARCH m USING INDEX|SEARCH m USING COVERING INDEX/.test(detail)),identities.details.join("\n"));
   for(const alias of ["r","e","c"])
    assert.ok(payloads.details.some(detail=>new RegExp("SEARCH "+alias+" USING (?:COVERING )?INDEX").test(detail)),payloads.details.join("\n"));
   assert.ok(payloads.details.every(detail=>!/^SCAN (r|e|c)(?: |$)/.test(detail)),payloads.details.join("\n"));
  },undefined,"read");
 }finally{db.close();}
});

test("filtered search continuation preserves order across collections and kinds",async()=>{
 const {db,search}=await fixture();
 try{
  const expected=["auth#context/oauth","auth#section/login","auth#section/signup","private#context/secret"];
  const actual=[];
  let request={query:"OAuth",limit:1};
  for(let i=0;i<8;i++){
   const page=await search.search(identity,request);
   actual.push(...Array.from(page.matchAll(/^## Result: (.+)$/gm),m=>m[1]));
   const cursor=/^Next: (\S+)$/m.exec(page)?.[1];
   if(!cursor){assert.deepEqual(actual,expected);return;}
   request={cursor};
  }
  assert.fail("Search continuation did not terminate.");
 }finally{db.close();}
});

test("search excerpt includes a payload match beyond the initial excerpt window",async()=>{
 const {db,search}=await fixture();
 try{
  await search.write(identity,{operation:"create",markdown:"# Collection: excerpts\n\n## Context: detail\n\n"+"Background ".repeat(30)+"DistinctiveNeedle follows.\n"});
  const result=await search.search(identity,{query:"distinctiveneedle",scope:["excerpts"],kinds:["context"]});
  assert.match(result,/## Result: excerpts#context\/detail/);
  const excerpt=result.trimEnd().split("\n\n").at(-1);
  assert.match(excerpt,/DistinctiveNeedle/);
  assert.ok([...excerpt].length<=160);
 }finally{db.close();}
});

test("final filtered page omits continuation when remaining candidates do not match",async()=>{
 const {db,search}=await fixture();
 try{
  const result=await search.search(identity,{query:"OAuth login.",limit:1});
  assert.match(result,/## Result: auth#section\/login/);
  assert.doesNotMatch(result,/^Next:/m);
 }finally{db.close();}
});

test("search excerpt prioritizes a long matching term over preceding context",async()=>{
 const {db,search}=await fixture();
 try{
  const needle="Distinctive"+"x".repeat(140);
  await search.write(identity,{operation:"create",markdown:"# Collection: excerpts\n\n## Context: detail\n\n"+"Background ".repeat(30)+needle+" follows.\n"});
  const result=await search.search(identity,{query:needle,scope:["excerpts"],kinds:["context"]});
  const excerpt=result.trimEnd().split("\n\n").at(-1);
  assert.ok(excerpt.includes(needle));
  assert.ok([...excerpt].length<=160);
 }finally{db.close();}
});

test("search advertises exact UTF-8 bytes of canonical standalone retrieval",async()=>{
 const {db,search}=await fixture();
 try{
  await search.write(identity,{operation:"create",markdown:"# Collection: unicode\nContexts: framing\n\n## Section: detail\n\n日本語 café 😀\n\n## Context: framing\n\n背景 café.\n"});
  for(const [kind,reference] of [["collection","unicode"],["section","unicode#section/detail"],["context","unicode#context/framing"]]){
   const result=await search.search(identity,{scope:["unicode"],kinds:[kind]});
   const advertised=/^Bytes: (\d+)$/m.exec(result);
   assert.ok(advertised,result);
   const actual=await search.read(identity,{references:[reference]});
   assert.equal(Number(advertised[1]),Buffer.byteLength(actual,"utf8"),reference);
  }
 }finally{db.close();}
});

test("collection descriptions remain available independently of optional full sizing",async()=>{
 const {db,search}=await fixture();
 try{
  const sections=Array.from({length:33},(_,i)=>"## Section: part-"+i+"\n\n"+(i===0?"Useful first section.":"Additional section.")+"\n").join("\n");
  await search.write(identity,{operation:"create",markdown:"# Collection: large\nContexts: framing\n\n"+sections+"\n## Context: framing\n\nShared background.\n"});
  const result=await search.search(identity,{scope:["large"],kinds:["collection"]});
  assert.match(result,/## Result: large\nRevision: [^\n]+\nBytes: unknown\n\nUseful first section\./);
  const contextOnly=await search.search(identity,{scope:["private"],kinds:["collection"]});
  assert.match(contextOnly,/Bytes: \d+\n\nOAuth secret\./);
  const small=await search.search(identity,{scope:["auth"],kinds:["collection"]});
  assert.match(small,/Bytes: \d+\n\nOAuth login\./);
  assert.equal(Number(/^Bytes: (\d+)$/m.exec(small)[1]),Buffer.byteLength(await search.read(identity,{references:["auth"]}),"utf8"));
 }finally{db.close();}
});

test("search excerpt maps expanded Unicode lowercase offsets to original code points",async()=>{
 const {db,search}=await fixture();
 try{
  const needle="Distinctive"+"x".repeat(140);
  await search.write(identity,{operation:"create",markdown:"# Collection: folded\n\n## Context: detail\n\n"+"İ".repeat(200)+" "+needle+" follows.\n"});
  const result=await search.search(identity,{query:needle,scope:["folded"],kinds:["context"]});
  assert.match(result,/## Result: folded#context\/detail/);
  const excerpt=result.trimEnd().split("\n\n").at(-1);
  assert.ok(excerpt.includes(needle),excerpt);
  assert.ok([...excerpt].length<=160);
 }finally{db.close();}
});
