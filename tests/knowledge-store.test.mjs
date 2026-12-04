import {KnowledgeRows} from "../src/storage/KnowledgeRows.ts";
import { WriteAcknowledgement } from "../src/tools/WriteAcknowledgement.ts";
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeStore} from "../src/storage/KnowledgeStore.ts";

const schema=readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8");
const identity={principal:"writer",scopes:["pmcp:write"]};
const input="# Collection: auth\nContexts: oauth\n\n## Section: login\n\nShared\n\n## Context: oauth\n\nShared\n";
function fixture(){
  const db=new DatabaseSync(":memory:");
  const adapter=new SqliteKnowledgeDatabase(db);
  db.exec(schema);
  return {db,adapter,store:new KnowledgeStore(adapter)};
}
test("atomic publication deduplicates content and unchanged submission writes zero rows",async()=>{
  const {db,store}=fixture();
  try{
    const created=await store.write(identity,{operation:"create",markdown:input});
    assert.equal(db.prepare("SELECT count(*) AS n FROM content").get().n,1);
    const section=created.changed.find(p=>p.kind==="section");
    const context=created.changed.find(p=>p.kind==="context");
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    const readback="# Collection: auth@"+created.revision+"\n\n## Section: login@"+section.revision+
      "\nContexts: oauth\n\nShared\n\n## Context: oauth@"+context.revision+"\n\nShared\n";
    const unchanged=await store.write(identity,{operation:"update",markdown:readback});
    assert.equal(unchanged.unchanged,true);
    assert.equal(unchanged.revision,created.revision);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
    const changed=await store.write({principal:"different-writer",scopes:["pmcp:write"]},{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+context.revision+"\n\nChanged\n"});
    assert.equal(changed.changed.length,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM context_revisions").get().n,2);
    assert.equal(db.prepare("SELECT target_revision FROM section_context_pins").get().target_revision,context.revision);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});
test("permission denial and failed head publication leave no partial changes",async()=>{
  const {db,store}=fixture();
  try{
    await assert.rejects(store.write({principal:"other",scopes:["pmcp:read"]},{operation:"create",markdown:input}),/FORBIDDEN/);
    db.exec("CREATE TRIGGER fail_head BEFORE INSERT ON collection_heads BEGIN SELECT RAISE(ABORT,'test failure'); END;");
    await assert.rejects(store.write(identity,{operation:"create",markdown:input}),/test failure/);
    for(const table of ["collections","content","contexts","frames","documents","collection_revisions","section_revisions","collection_heads"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0,table);
  }finally{db.close();}
});

test("store routes search and retrieval to read mode and publication to write mode",async()=>{
  const {db,adapter}=fixture();
  try{
    const modes=[];
    const store=new KnowledgeStore({transaction(work,signal,mode){
      modes.push(mode??"write");return adapter.transaction(work,signal,mode);
    }});
    await store.write(identity,{operation:"create",markdown:input});
    const reader={principal:"reader",scopes:["pmcp:read"]};
    await store.search(reader,{query:"auth"});
    // Even a rejected retrieval must use the read transaction path.
    await store.read(reader,{references:["auth"]}).catch(()=>{});
    assert.deepEqual(modes,["write","read","read"]);
  }finally{db.close();}
});

test("discovery reports exact canonical UTF-8 byte counts for item selections",async()=>{
 const {db,store}=fixture();
 try{
  await store.write(identity,{operation:"create",markdown:input.replaceAll("Shared","Shared café 日本語")});
  const reader={principal:"reader",scopes:["pmcp:read"]};
  const exact=await store.read(reader,{references:["auth#section/login"]});
  const size=Buffer.byteLength(exact,"utf8");
  const search=await store.search(reader,{query:"login"});
  assert.match(search,new RegExp("Bytes: "+size+"(?:\\n|$)"));
  const overview=await store.read(reader,{references:["auth"],overview:true});
  assert.match(overview,new RegExp("auth#section/login \\|[^\\n]+\\| "+size+" \\|"));
 }finally{db.close();}
});

test("collection discovery sizes and oversized read alternatives match complete retrieval",async()=>{
 const {db,store}=fixture();
 try{
  const markdown="# Collection: auth\nContexts: oauth\n\n## Section: login\n\n"+"a".repeat(600)+"\n\n## Section: logout\n\n"+"b".repeat(600)+"\n\n## Context: oauth\n\nBackground.\n";
  await store.write(identity,{operation:"create",markdown});
  const reader={principal:"reader",scopes:["pmcp:read"]};
  const full=await store.read(reader,{references:["auth"]});
  const result=await store.search(reader,{query:"auth",kinds:["collection"]});
  assert.match(result,new RegExp("Bytes: "+Buffer.byteLength(full,"utf8")+"(?:\\n|$)"));
  const section=await store.read(reader,{references:["auth#section/login"]});
  await assert.rejects(store.read(reader,{references:["auth"],max_bytes:1024}),error=>{
    assert.equal(error.code,"RESPONSE_LIMIT");
    assert.match(error.problem,/Available selections/);
    assert.match(error.problem,new RegExp("auth#section/login@[^ ]+ — "+Buffer.byteLength(section,"utf8")+" bytes"));
    return true;
  });
 }finally{db.close();}
});

test("historical retrieval distinguishes missing revisions only for visible identities",async()=>{
 const {db,store}=fixture();
 try{
  const initial=await store.write(identity,{operation:"create",markdown:input});
  const reader={principal:"reader",scopes:["pmcp:read"]};
  const context=initial.changed.find(p=>p.kind==="context");
  await store.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+context.revision+"\n\nNew context.\n"});
  assert.match(await store.read(reader,{references:["auth#context/oauth@"+context.revision]}),/Shared/);
  assert.match(await store.read(reader,{references:["auth@"+initial.revision]}),/Shared/);
  for(const reference of ["auth@missing","auth#context/oauth@missing"])
   await assert.rejects(store.read(reader,{references:[reference]}),error=>error.code==="REVISION_UNAVAILABLE");
  for(const reference of ["unknown@missing","auth#context/unknown@missing","auth#context/unknown"])
   await assert.rejects(store.read(reader,{references:[reference]}),error=>error.code==="NOT_FOUND");
  await assert.rejects(store.read(identity,{references:["auth@missing"]}),/NOT_FOUND/);
  const current=await store.read(reader,{references:["auth#context/oauth"],known:["auth#context/oauth@missing"]});
  assert.match(current,/New context/);
 }finally{db.close();}
});

test("acknowledgement admission rejects a mutation before any publication",async()=>{
 const {db,store}=fixture();
 try{
  const before=db.prepare("SELECT total_changes() AS n").get().n;
  const name="a".repeat(900);
  const markdown="# Collection: auth\n\n"+Array.from({length:80},(_,i)=>"## Context: "+name+"-"+i+"\n\nShared.\n").join("\n");
  await assert.rejects(store.write(identity,{operation:"create",markdown},undefined,receipt=>new WriteAcknowledgement().render(receipt)),error=>error.code==="RESOURCE_LIMIT");
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  assert.equal(db.prepare("SELECT count(*) AS n FROM collections").get().n,0);
  const response=await store.write(identity,{operation:"create",markdown:input},undefined,receipt=>new WriteAcknowledgement().render(receipt));
  assert.match(response,/# Written: auth@/);
 }finally{db.close();}
});

test("transaction-local exact dependency reuse avoids redundant SQL without confusing historical and current revisions",async()=>{
 const {db,store,adapter}=fixture();
 try{
  const initial=await store.write(identity,{operation:"create",markdown:input});
  const old=initial.changed.find(p=>p.kind==="context");
  const updated=await store.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+old.revision+"\n\nNew context.\n"});
  const next=updated.changed.find(p=>p.kind==="context");
  await adapter.transaction(async tx=>{
   let queries=0;
   const rows=new KnowledgeRows({async query(sql,args){queries++;return tx.query(sql,args);},execute:(sql,args)=>tx.execute(sql,args)});
   const historical=await rows.lookup(old);
   assert.equal(historical.payload,"Shared");
   const count=queries;
   const again=await rows.lookup(old);
   assert.deepEqual(again,historical);
   assert.equal(queries,count);
   historical.payload="caller mutation";
   assert.equal((await rows.lookup(old)).payload,"Shared");
   const current=await rows.lookup({collection:"auth",kind:"context",name:"oauth"});
   assert.equal(current.reference.revision,next.revision);
   assert.equal(current.payload,"New context.");
   const resolved=queries;
   assert.deepEqual(await rows.lookup(next),current);
   assert.deepEqual(await rows.lookup({collection:"auth",kind:"context",name:"oauth"}),current);
   assert.equal(queries,resolved);
   assert.equal((await rows.lookup(old)).reference.revision,old.revision);
  },undefined,"read");
  await store.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+next.revision+"\n\nNewest.\n"});
  assert.match(await store.read({principal:"reader",scopes:["pmcp:read"]},{references:["auth#context/oauth"]}),/Newest\./);
 }finally{db.close();}
});
test("shared dependency mutation resolves each stored context payload once per planning transaction",async()=>{
 const {db,store,adapter}=fixture();
 try{
  const initial=await store.write(identity,{operation:"create",markdown:input});
  const context=initial.changed.find(p=>p.kind==="context");
  let reads=0;
  const measured=new KnowledgeStore({transaction(work,signal,mode){
   return adapter.transaction(tx=>work({
    async query(sql,args){if(sql.includes("FROM context_revisions r JOIN contexts"))reads++;return tx.query(sql,args);},
    execute:(sql,args)=>tx.execute(sql,args)
   }),signal,mode);
  }});
  const result=await measured.write(identity,{operation:"update",markdown:"# Collection: auth\n\n"+Array.from({length:6},(_,i)=>"## Section: extra-"+i+"\nContexts: oauth@"+context.revision+"\n\nExtra.\n").join("\n")});
  assert.equal(result.changed.length,6);
  assert.equal(reads,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM section_revisions").get().n,7);
 }finally{db.close();}
});

test("publication batches membership and ordered pins while verifying shared content once",async()=>{
 const {db,adapter}=fixture();
 try{
  const statements=[];
  const measured=new KnowledgeStore({transaction(work,signal,mode){
   return adapter.transaction(tx=>work({
    async query(sql,args){statements.push({sql,args});return tx.query(sql,args);},
    async execute(sql,args){statements.push({sql,args});return tx.execute(sql,args);}
   }),signal,mode);
  }});
  const names=Array.from({length:65},(_,i)=>"context-"+i);
  const markdown="# Collection: batch\n\n## Section: example\nContexts: "+names.join(", ")+"\n\nShared.\n\n"+
    names.map(name=>"## Context: "+name+"\n\nShared.\n").join("\n");
  const receipt=await measured.write(identity,{operation:"create",markdown});
  assert.equal(receipt.changed.length,66);
  assert.equal(statements.filter(x=>x.sql==="SELECT content FROM content WHERE id=?").length,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM content").get().n,1);
  const membership=statements.filter(x=>x.sql.startsWith("INSERT INTO collection_contexts VALUES "));
  const associations=statements.filter(x=>x.sql.startsWith("INSERT INTO section_context_pins VALUES "));
  assert.deepEqual(membership.map(x=>x.args.length),[64*4,4]);
  assert.deepEqual(associations.map(x=>x.args.length),[64*7,7]);
  assert.deepEqual(db.prepare("SELECT target_name FROM section_context_pins ORDER BY position").all().map(x=>x.target_name),names);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 }finally{db.close();}
});
test("failure in a later publication batch rolls back all earlier inserts",async()=>{
 const {db,store}=fixture();
 try{
  db.exec("CREATE TRIGGER reject_late_pin BEFORE INSERT ON section_context_pins WHEN NEW.position=64 BEGIN SELECT RAISE(ABORT,'late batch failure'); END;");
  const names=Array.from({length:65},(_,i)=>"context-"+i);
  const markdown="# Collection: batch\n\n## Section: example\nContexts: "+names.join(", ")+"\n\nShared.\n\n"+
    names.map(name=>"## Context: "+name+"\n\nShared.\n").join("\n");
  await assert.rejects(store.write(identity,{operation:"create",markdown}),/late batch failure/);
  for(const table of ["collections","content","contexts","context_revisions","frames","section_revisions","section_context_pins","collection_heads"])
   assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0,table);
 }finally{db.close();}
});

test("context named none supports publication and canonical read-to-write no-op",async()=>{
 const {db,store}=fixture();
 try{
  const actor={principal:"writer",scopes:["pmcp:read","pmcp:write"]};
  const markdown="# Collection: auth\n\n## Section: login\nContexts: none\nRules: none\n\nInformation.\n\n## Context: none\n\nBackground.\n";
  const created=await store.write(actor,{operation:"create",markdown});
  const context=created.changed.find(p=>p.kind==="context");
  assert.equal(context.name,"none");
  const readback=await store.read(actor,{references:["auth"]});
  assert.ok(readback.includes("Contexts: none@"+context.revision));
  assert.ok(readback.includes("Rules: none"));
  const before=db.prepare("SELECT total_changes() AS n").get().n;
  const unchanged=await store.write(actor,{operation:"update",markdown:readback});
  assert.equal(unchanged.unchanged,true);
  assert.equal(unchanged.revision,created.revision);
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
 }finally{db.close();}
});

// --- Stored row limits (merged from knowledge-rows-limits.test.mjs) ---
test("oversized stored collection membership is a resource limit",async()=>{
  const rows=new KnowledgeRows({query:async sql=>{
    if(sql.includes("collection_heads"))return [{revision:"r1"}];
    assert.match(sql,/LIMIT 4097/);
    return Array.from({length:4097},(_,i)=>({name:"item-"+i,revision:"r1"}));
  }});
  await assert.rejects(rows.snapshot("auth"),{code:"RESOURCE_LIMIT",problem:"Collection membership limit exceeded."});
});

test("oversized stored dependency associations are a resource limit",async()=>{
  const rows=new KnowledgeRows({query:async sql=>{
    if(sql.includes(" AS payload"))return [{payload:"text"}];
    assert.match(sql,/LIMIT 129/);
    return Array.from({length:129},(_,i)=>({target_collection:"auth",target_name:"item-"+i,target_revision:"r1"}));
  }});
  await assert.rejects(rows.lookup({collection:"auth",kind:"context",name:"oauth",revision:"r1"}),{code:"RESOURCE_LIMIT",problem:"Stored association limit exceeded."});
});
