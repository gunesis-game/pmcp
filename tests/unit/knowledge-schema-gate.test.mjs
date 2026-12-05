import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {SchemaSql} from "../../src/storage/SchemaSql.ts";
import {KnowledgeSchema} from "../../src/storage/KnowledgeSchema.ts";
import {SqliteKnowledgeDatabase} from "../../src/storage/SqliteKnowledgeDatabase.ts";

test("schema initialization is atomic, versioned and repeatable",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const adapter=new SqliteKnowledgeDatabase(db);
    const schema=new KnowledgeSchema();
    await schema.initialize(adapter);
    assert.equal(db.prepare("SELECT version FROM pmcp_schema").get().version,1);
    db.exec("INSERT INTO collections VALUES ('preserved')");
    await schema.initialize(adapter);
    assert.equal(db.prepare("SELECT name FROM collections").get().name,"preserved");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});

test("schema initialization refuses existing unversioned, unknown version and incomplete versioned databases",async()=>{
  for(const [setup,error] of [
    ["CREATE TABLE unrelated (id INTEGER)",/nonempty unversioned/],
    ["CREATE TABLE pmcp_schema (version INTEGER)",/Database schema structure differs/]
  ]){
    const db=new DatabaseSync(":memory:");
    try{
      const adapter=new SqliteKnowledgeDatabase(db);
      db.exec(setup);
      const before=db.prepare("SELECT type,name FROM sqlite_schema").all();
      const version=db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n;
      await assert.rejects(new KnowledgeSchema().initialize(adapter),error);
      assert.deepEqual(db.prepare("SELECT type,name FROM sqlite_schema").all(),before);
      assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n,version);
    }finally{db.close();}
  }
});

test("schema initialization rolls back schema and version on injected failure",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const adapter=new SqliteKnowledgeDatabase(db);
    const failing={transaction(work,signal,mode){
      return adapter.transaction(tx=>work({query:tx.query,async execute(sql,args){
        const result=await tx.execute(sql,args);
        if(sql==="INSERT INTO pmcp_schema(version) VALUES (1)")throw new Error("injected failure");
        return result;
      }}),signal,mode);
    }};
    await assert.rejects(new KnowledgeSchema().initialize(failing),/injected failure/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n,0);
    await new KnowledgeSchema().initialize(adapter);
  }finally{db.close();}
});

test("schema gate rejects changed definitions even when object names and version match",async()=>{
  for(const change of [
    "ALTER TABLE collections ADD COLUMN unexpected TEXT",
    "DROP INDEX section_context_usage; CREATE INDEX section_context_usage ON section_context_pins(target_name)",
    "CREATE TRIGGER unexpected AFTER INSERT ON collections BEGIN SELECT 1; END",
    "ALTER TABLE documents RENAME TO old_documents"
  ]){
    const db=new DatabaseSync(":memory:");
    try{
      const adapter=new SqliteKnowledgeDatabase(db);
      const schema=new KnowledgeSchema();
      await schema.initialize(adapter);
      db.exec("INSERT INTO collections VALUES ('preserved')");
      db.exec(change);
      const before=db.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY type,name").all();
      await assert.rejects(schema.initialize(adapter),/structure differs/);
      assert.deepEqual(db.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY type,name").all(),before);
      assert.equal(db.prepare("SELECT name FROM collections").get().name,"preserved");
      assert.equal(db.prepare("SELECT version FROM pmcp_schema").get().version,1);
    }finally{db.close();}
  }
});

test("schema gate preserves exact Turso MVCC metadata during initialization and verification",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE __turso_internal_mvcc_meta (k TEXT, v INTEGER NOT NULL)");
    db.exec("INSERT INTO __turso_internal_mvcc_meta VALUES ('test',42)");
    const adapter=new SqliteKnowledgeDatabase(db);
    const schema=new KnowledgeSchema();
    await schema.initialize(adapter);
    await schema.initialize(adapter);
    assert.equal(db.prepare("SELECT version FROM pmcp_schema").get().version,1);
    assert.equal(db.prepare("SELECT v FROM __turso_internal_mvcc_meta").get().v,42);
    db.exec("CREATE TABLE __turso_unexpected (id INTEGER)");
    await assert.rejects(schema.initialize(adapter),/structure differs/);
  }finally{db.close();}
});

test("schema gate refuses altered MVCC metadata and unrelated tables",async()=>{
  for(const setup of [
    "CREATE TABLE __turso_internal_mvcc_meta (k TEXT, v INTEGER)",
    "CREATE TABLE __turso_internal_mvcc_meta (k TEXT, v INTEGER NOT NULL); CREATE TABLE unrelated (id INTEGER)"
  ]){
    const db=new DatabaseSync(":memory:");
    try{
      db.exec(setup);
      await assert.rejects(new KnowledgeSchema().initialize(new SqliteKnowledgeDatabase(db)),/nonempty unversioned/);
      assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='pmcp_schema'").get().n,0);
    }finally{db.close();}
  }
});

test("schema gate rejects missing or unsupported version records without repair",async()=>{
  for(const change of ["DELETE FROM pmcp_schema","PRAGMA ignore_check_constraints=ON; UPDATE pmcp_schema SET version=2"]){
    const db=new DatabaseSync(":memory:");
    try{
      const adapter=new SqliteKnowledgeDatabase(db);
      const schema=new KnowledgeSchema();
      await schema.initialize(adapter);
      db.exec(change);
      const before=db.prepare("SELECT version FROM pmcp_schema").all();
      await assert.rejects(schema.initialize(adapter),/Unsupported database schema version/);
      assert.deepEqual(db.prepare("SELECT version FROM pmcp_schema").all(),before);
    }finally{db.close();}
  }
});

test("schema tokens ignore formatting but preserve literals and token boundaries",()=>{
  const tokens=sql=>SchemaSql.tokens(sql);
  assert.deepEqual(tokens("CHECK (version >= 1)"),tokens("CHECK(version>=1)"));
  assert.notDeepEqual(tokens("CHECK(version>=1)"),tokens("CHECK(version > = 1)"));
  assert.notDeepEqual(tokens("NOT NULL"),tokens("NOTNULL"));
  assert.notDeepEqual(tokens("GLOB 'a b'"),tokens("GLOB 'ab'"));
  assert.notDeepEqual(tokens("GLOB 'a'' b'"),tokens("GLOB 'a''b'"));
  assert.notDeepEqual(tokens("CREATE TABLE"),tokens("create TABLE"));
  for(const sql of ["a/*x*/b","a--x","'unterminated",'"quoted"',"a\u00a0b"])assert.equal(tokens(sql),null);
});

test("schema gate accepts catalog formatting changes but rejects changed literal contents",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const adapter=new SqliteKnowledgeDatabase(db);
    const schema=new KnowledgeSchema();
    await schema.initialize(adapter);
    const catalog=transform=>({transaction(work,signal,mode){
      return adapter.transaction(tx=>work({execute:tx.execute,async query(sql,args){
        const rows=await tx.query(sql,args);
        return sql.includes("FROM sqlite_schema")?rows.map(row=>({...row,sql:transform(row.sql)})):rows;
      }}),signal,mode);
    }});
    await schema.initialize(catalog(sql=>sql.replace(/\n\s*/g," ").replace(/ *, */g,", ")));
    await assert.rejects(schema.initialize(catalog(sql=>sql.replace("*[^0-9a-f]*","*[^0-9a-f ]*"))),/structure differs/);
  }finally{db.close();}
});
