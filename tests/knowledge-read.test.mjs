import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeStore} from "../src/storage/KnowledgeStore.ts";
import {KnowledgeReadStore} from "../src/storage/KnowledgeReadStore.ts";
import {ItemReader} from "../src/markdown/ItemReader.ts";

const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
const identity={principal:"owner",scopes:["pmcp:read","pmcp:write"]};
async function fixture(){
 const db=new DatabaseSync(":memory:");
 const adapter=new SqliteKnowledgeDatabase(db);
 db.exec(schema);
 db.exec("INSERT INTO collections VALUES ('auth'),('external'); INSERT INTO collection_permissions VALUES ('auth','owner','read'),('auth','owner','write'),('external','owner','read'),('external','owner','write');");
 const write=new KnowledgeStore(adapter),read=new KnowledgeReadStore(adapter);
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
test("revoked dependency access fails closed even when requested knowledge is known",async()=>{
 const {db,read,created}=await fixture();
 try{
  db.exec("DELETE FROM collection_permissions WHERE collection='external' AND action='read'");
  await assert.rejects(read.read(identity,{references:["auth"],known:["auth@"+created.revision]}),/unavailable/i);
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
