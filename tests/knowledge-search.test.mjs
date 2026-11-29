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
