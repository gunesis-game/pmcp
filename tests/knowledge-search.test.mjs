import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeStore} from "../src/storage/KnowledgeStore.ts";
import {KnowledgeSearchStore} from "../src/storage/KnowledgeSearchStore.ts";
import {SearchCursor} from "../src/knowledge/SearchCursor.ts";
const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
const identity={principal:"owner",scopes:["pmcp:read","pmcp:write"]};
async function fixture(){
 const db=new DatabaseSync(":memory:"),adapter=new SqliteKnowledgeDatabase(db);
 db.exec(schema);
 db.exec("INSERT INTO collections VALUES ('auth'),('private'); INSERT INTO collection_permissions VALUES ('auth','owner','read'),('auth','owner','write'),('private','owner','read'),('private','owner','write');");
 const writer=new KnowledgeStore(adapter);
 const created=await writer.write(identity,{operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nOAuth login.\n\n## Section: signup\n\nOAuth signup.\n\n## Context: oauth\n\nBackground.\n"});
 await writer.write(identity,{operation:"create",markdown:"# Collection: private\n\n## Context: secret\n\nOAuth secret.\n"});
 db.exec("DELETE FROM collection_permissions WHERE collection='private' AND action='read'");
 return {db,search:new KnowledgeSearchStore(adapter),created};
}
test("authorized discovery, cursor filters and revocation",async()=>{
 const {db,search}=await fixture();
 try{
  const first=await search.search(identity,{query:"OAuth",kinds:["section"],limit:1});
  assert.match(first,/auth#section\/login/);
  const cursor=/Next: (\S+)/.exec(first)[1];
  await assert.rejects(search.search(identity,{cursor,query:"changed"}),/INVALID_REQUEST/);
  const second=await search.search(identity,{cursor});
  assert.match(second,/auth#section\/signup/);
  assert.doesNotMatch(second,/Next:/);
  assert.doesNotMatch(await search.search(identity,{query:"secret"}),/private|OAuth secret/);
  db.exec("DELETE FROM collection_permissions WHERE collection='auth' AND action='read'");
  assert.match(await search.search(identity,{cursor}),/No results/);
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
