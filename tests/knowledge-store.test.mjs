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
  // Explicit administrative provisioning: no arbitrary authenticated creation.
  db.exec("INSERT INTO collections VALUES ('auth'); INSERT INTO collection_permissions VALUES ('auth','writer','write');");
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
    const changed=await store.write(identity,{operation:"update",markdown:"# Collection: auth\n\n## Context: oauth@"+context.revision+"\n\nChanged\n"});
    assert.equal(changed.changed.length,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM context_revisions").get().n,2);
    assert.equal(db.prepare("SELECT target_revision FROM section_context_pins").get().target_revision,context.revision);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});
test("permission denial and failed head publication leave no partial changes",async()=>{
  const {db,store}=fixture();
  try{
    await assert.rejects(store.write({principal:"other",scopes:["pmcp:write"]},{operation:"create",markdown:input}),/unavailable/);
    db.exec("CREATE TRIGGER fail_head BEFORE INSERT ON collection_heads BEGIN SELECT RAISE(ABORT,'test failure'); END;");
    await assert.rejects(store.write(identity,{operation:"create",markdown:input}),/test failure/);
    for(const table of ["content","contexts","frames","documents","collection_revisions","section_revisions","collection_heads"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0,table);
  }finally{db.close();}
});
