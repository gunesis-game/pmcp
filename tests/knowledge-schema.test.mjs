import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {ContentAddress} from "../src/knowledge/ContentAddress.ts";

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

test("durable schema supports sharing, ordered snapshots, exact external pins and independent grants",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    db.exec("BEGIN");
    db.exec(readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8"));
    db.exec("COMMIT");
    const content=new ContentAddress().create("shared information");
    db.prepare("INSERT INTO content VALUES (?,?)").run(content.Id,content.content);
    assert.throws(()=>db.prepare("INSERT INTO content VALUES (?,?)").run(content.Id,content.content));
    db.prepare("INSERT INTO contexts VALUES (?,?)").run("ctx",content.Id);
    db.prepare("INSERT INTO frames VALUES (?,?)").run("frame",content.Id);
    db.exec("INSERT INTO frame_contexts VALUES ('frame','ctx',0); INSERT INTO documents VALUES ('doc'); INSERT INTO document_frames VALUES ('doc','frame',0);");
    db.exec("INSERT INTO collections VALUES ('a'),('b'); INSERT INTO collection_revisions VALUES ('a','r1','doc'); INSERT INTO collection_heads VALUES ('a','r1');");
    db.exec("INSERT INTO section_revisions VALUES ('a','s','r1','frame'); INSERT INTO context_revisions VALUES ('b','c','r1','ctx'); INSERT INTO section_context_pins VALUES ('a','s','r1',0,'b','c','r1'); INSERT INTO collection_sections VALUES ('a','r1','s','r1',0);");
    assert.throws(()=>db.exec("INSERT INTO section_context_pins VALUES ('a','s','r1',1,'b','c','missing')"));
    assert.throws(()=>db.exec("DELETE FROM context_revisions WHERE collection='b' AND name='c'"));
    assert.throws(()=>db.exec("INSERT INTO frame_contexts VALUES ('frame','ctx',1)"));
    db.exec("INSERT INTO collection_permissions VALUES ('a','principal','read')");
    assert.equal(db.prepare("SELECT count(*) AS n FROM collection_permissions WHERE principal=? AND action=?").get("principal","write").n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content").get().n,1);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    db.exec("BEGIN");
    db.exec("INSERT INTO collection_revisions VALUES ('a','r2','doc'); UPDATE collection_heads SET revision='r2' WHERE collection='a';");
    db.exec("ROLLBACK");
    assert.equal(db.prepare("SELECT revision FROM collection_heads WHERE collection='a'").get().revision,"r1");
  } finally {db.close();}
});
