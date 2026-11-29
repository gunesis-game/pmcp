import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {KnowledgeMigration} from "../src/storage/KnowledgeMigration.ts";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";

test("initial migration is atomic, versioned and repeatable",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const adapter=new SqliteKnowledgeDatabase(db);
    const migration=new KnowledgeMigration();
    await migration.initialize(adapter);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version,1);
    db.exec("INSERT INTO collections VALUES ('preserved')");
    await migration.initialize(adapter);
    assert.equal(db.prepare("SELECT name FROM collections").get().name,"preserved");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});

test("migration refuses existing unversioned, unknown version and incomplete versioned databases",async()=>{
  for(const [setup,error] of [
    ["CREATE TABLE unrelated (id INTEGER)",/nonempty unversioned/],
    ["PRAGMA user_version=2",/Unsupported/],
    ["PRAGMA user_version=1",/Unexpected database schema objects/]
  ]){
    const db=new DatabaseSync(":memory:");
    try{
      const adapter=new SqliteKnowledgeDatabase(db);
      db.exec(setup);
      const before=db.prepare("SELECT type,name FROM sqlite_schema").all();
      const version=db.prepare("PRAGMA user_version").get().user_version;
      await assert.rejects(new KnowledgeMigration().initialize(adapter),error);
      assert.deepEqual(db.prepare("SELECT type,name FROM sqlite_schema").all(),before);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version,version);
    }finally{db.close();}
  }
});

test("migration rolls back schema and version on injected failure",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const adapter=new SqliteKnowledgeDatabase(db);
    const failing={transaction(work,signal,mode){
      return adapter.transaction(tx=>work({query:tx.query,async execute(sql,args){
        const result=await tx.execute(sql,args);
        if(sql==="PRAGMA user_version=1")throw new Error("injected failure");
        return result;
      }}),signal,mode);
    }};
    await assert.rejects(new KnowledgeMigration().initialize(failing),/injected failure/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n,0);
    await new KnowledgeMigration().initialize(adapter);
  }finally{db.close();}
});
