import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {ContentAddress} from "../../src/knowledge/ContentAddress.ts";

test("content IDs hash exact UTF-8 bytes without normalization or role prefixes",()=>{
  const address=new ContentAddress();
  assert.equal(address.create("abc").Id,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(address.create("").Id,"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.notEqual(address.create("é").Id,address.create("e\u0301").Id);
  assert.notEqual(address.create("x\r\n").Id,address.create("x\n").Id);
  assert.equal(address.verify(address.create("café")),true);
  assert.equal(address.verify({...address.create("a"),content:"b"}),false);
  assert.throws(()=>address.create("\ud800"),/Unicode/);
});

test("durable schema supports sharing, ordered snapshots, exact external pins and knowledge-only tables",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    db.exec("BEGIN");
    db.exec(readFileSync(new URL("../../src/storage/knowledge-v1.sql",import.meta.url),"utf8"));
    db.exec("COMMIT");
    const content=new ContentAddress().create("shared information");
    db.prepare("INSERT INTO content VALUES (?,?)").run(content.Id,content.content);
    assert.throws(()=>db.prepare("INSERT INTO content VALUES (?,?)").run(content.Id,content.content));
    db.prepare("INSERT INTO contexts VALUES (?,?)").run("ctx",content.Id);
    db.prepare("INSERT INTO frames VALUES (?,?)").run("frame",content.Id);
    db.exec("INSERT INTO documents VALUES ('doc');");
    db.exec("INSERT INTO collections VALUES ('a'),('b'); INSERT INTO collection_revisions VALUES ('a','r1','doc'); INSERT INTO collection_heads VALUES ('a','r1');");
    db.exec("INSERT INTO section_revisions VALUES ('a','s','r1','frame'); INSERT INTO context_revisions VALUES ('b','c','r1','ctx'); INSERT INTO section_context_pins VALUES ('a','s','r1',0,'b','c','r1'); INSERT INTO collection_sections VALUES ('a','r1','s','r1',0);");
    assert.throws(()=>db.exec("INSERT INTO section_context_pins VALUES ('a','s','r1',1,'b','c','missing')"));
    assert.throws(()=>db.exec("DELETE FROM context_revisions WHERE collection='b' AND name='c'"));
    assert.throws(()=>db.exec("INSERT INTO section_context_pins VALUES ('a','s','r1',1,'b','c','r1')"));
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='collection_permissions'").get().n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content").get().n,1);
    // The five logical entities can be traversed without a second relationship representation.
    const composition=db.prepare("SELECT d.id AS document_id, s.frame_id, c.context_id FROM documents d JOIN collection_revisions cr ON cr.document_id=d.id JOIN collection_sections m ON m.collection=cr.collection AND m.collection_revision=cr.revision JOIN section_revisions s ON s.collection=m.collection AND s.name=m.name AND s.revision=m.revision JOIN section_context_pins p ON p.collection=s.collection AND p.name=s.name AND p.revision=s.revision JOIN context_revisions c ON c.collection=p.target_collection AND c.name=p.target_name AND c.revision=p.target_revision ORDER BY m.position,p.position").get();
    assert.deepEqual({...composition},{document_id:"doc",frame_id:"frame",context_id:"ctx"});
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n,18);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    db.exec("BEGIN");
    db.exec("INSERT INTO collection_revisions VALUES ('a','r2','doc'); UPDATE collection_heads SET revision='r2' WHERE collection='a';");
    db.exec("ROLLBACK");
    assert.equal(db.prepare("SELECT revision FROM collection_heads WHERE collection='a'").get().revision,"r1");
  } finally {db.close();}
});

// Keep the runtime asset identical to the authoritative SQL file.
test("portable schema asset is byte-identical to the authoritative DDL",async()=>{
  const {BundledKnowledgeSchema}=await import("../../src/storage/BundledKnowledgeSchema.ts");
  assert.deepEqual(Buffer.from(BundledKnowledgeSchema.source,"utf8"),readFileSync(new URL("../../src/storage/knowledge-v1.sql",import.meta.url)));
});
