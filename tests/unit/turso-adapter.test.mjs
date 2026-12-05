import { DatabaseConsumptionBudget } from "../../src/storage/DatabaseConsumptionBudget.ts";
import assert from "node:assert/strict";
import {test} from "node:test";
import {TursoKnowledgeDatabase} from "../../src/storage/TursoKnowledgeDatabase.ts";
import {BoundedKnowledgeDatabase} from "../../src/storage/BoundedKnowledgeDatabase.ts";
import {SqliteKnowledgeDatabase} from "../../src/storage/SqliteKnowledgeDatabase.ts";
import {DatabaseSync} from "node:sqlite";

function remote({foreignKeys=1,failCommit=false}={}){
  const calls=[];
  const transaction={
    execute:async statement=>{calls.push(statement);return {rows:statement.sql==="PRAGMA foreign_keys"?[{foreign_keys:foreignKeys}]:[],rowsAffected:1};},
    commit:async()=>{calls.push("commit");if(failCommit)throw new Error("private provider error");},
    rollback:async()=>{calls.push("rollback");},
    close:()=>{calls.push("close");}
  };
  return {calls,database:new TursoKnowledgeDatabase({transaction:async mode=>{calls.push(mode);return transaction;}})};
}

test("remote adapter uses one interactive write transaction and parameterized statements",async()=>{
  const {calls,database}=remote();
  let escaped;
  const result=await database.transaction(async tx=>{
    escaped=tx;
    return tx.execute("INSERT INTO content VALUES (?,?)",["id","text"]);
  });
  assert.equal(result,1);
  assert.deepEqual(calls,["write",{sql:"PRAGMA foreign_keys",args:[]},{sql:"INSERT INTO content VALUES (?,?)",args:["id","text"]},"commit","close"]);
  await assert.rejects(escaped.query("SELECT 1"),/unavailable/);
});

test("remote adapter rolls back failures, requires foreign keys and sanitizes uncertain commits",async()=>{
  for(const options of [{foreignKeys:0},{failCommit:true},{}]){
    const {calls,database}=remote(options);
    await assert.rejects(database.transaction(async()=>{if(!options.failCommit)throw new Error("private details");}),
      options.failCommit?/outcome uncertain/:/unavailable/);
    assert.ok(calls.includes("rollback"));assert.equal(calls.at(-1),"close");
  }
});

test("operation budgets roll back when limits are exceeded, including caught budget errors",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE data(value TEXT)");
    const database=new BoundedKnowledgeDatabase(new SqliteKnowledgeDatabase(db),{statements:3,returnedRows:2,affectedRows:1,bytes:1024});
    await assert.rejects(database.transaction(async tx=>{
      await tx.execute("INSERT INTO data VALUES (?)",["a"]);
      try{await tx.execute("INSERT INTO data VALUES (?)",["b"]);}catch{}
    }),/budget exceeded/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM data").get().n,0);
    await database.transaction(tx=>tx.execute("INSERT INTO data VALUES (?)",["a"]));
    assert.equal(db.prepare("SELECT count(*) AS n FROM data").get().n,1);
  }finally{db.close();}
});

test("caught SQL failure cannot commit and failed rollback retires adapter",async()=>{
 let commits=0,rollbacks=0,opened=0;
 const database=new TursoKnowledgeDatabase({async transaction(){
  opened++;
  return {async execute({sql}){if(sql==="PRAGMA foreign_keys")return {rows:[{foreign_keys:1}],rowsAffected:0};throw new Error("private");},
   async commit(){commits++;},async rollback(){rollbacks++;throw new Error("private");},close(){}};
 }});
 await assert.rejects(database.transaction(async tx=>{try{await tx.execute("failed");}catch{}return true;}),/unavailable/);
 assert.equal(commits,0);assert.equal(rollbacks,1);
 await assert.rejects(database.transaction(async()=>true),/unavailable/);
 assert.equal(opened,1);
});

test("uncertain remote acquisition retires adapter without exposing provider details",async()=>{
  let opened=0;
  const database=new TursoKnowledgeDatabase({async transaction(){
    opened++;throw new Error("private provider acquisition error");
  }});
  await assert.rejects(database.transaction(async()=>true),{message:"Database transaction unavailable."});
  await assert.rejects(database.transaction(async()=>true),{message:"Database transaction unavailable."});
  assert.equal(opened,1);
});

test("cancelled remote work settles before rollback and prevents further SQL or commit",async()=>{
  const controller=new AbortController();
  const calls=[];
  let release,started;
  const entered=new Promise(resolve=>{started=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const remote={
    async execute({sql}){
      calls.push(sql);
      if(sql==="PRAGMA foreign_keys")return {rows:[{foreign_keys:1}],rowsAffected:0};
      started();await blocked;return {rows:[],rowsAffected:1};
    },
    async commit(){calls.push("commit");},
    async rollback(){calls.push("rollback");},
    close(){calls.push("close");}
  };
  const database=new BoundedKnowledgeDatabase(new TursoKnowledgeDatabase({async transaction(){return remote;}}));
  const operation=database.transaction(async tx=>{
    try{await tx.execute("first");}catch{}
    try{await tx.execute("second");}catch{}
  },controller.signal);
  const rejected=assert.rejects(operation,{name:"AbortError"});
  await entered;
  controller.abort();
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  assert.deepEqual(calls,["PRAGMA foreign_keys","first"]);
  release();
  await rejected;
  assert.deepEqual(calls,["PRAGMA foreign_keys","first","rollback","close"]);
});

test("already cancelled operations never acquire a remote transaction",async()=>{
  const controller=new AbortController();controller.abort();
  const {database,calls}=remote();
  await assert.rejects(database.transaction(async()=>true,controller.signal),{name:"AbortError"});
  assert.deepEqual(calls,[]);
});

test("cancellation before SQLite commit rolls back completed statements",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE data(value TEXT)");
    const database=new BoundedKnowledgeDatabase(new SqliteKnowledgeDatabase(db));
    const controller=new AbortController();
    await assert.rejects(database.transaction(async tx=>{
      await tx.execute("INSERT INTO data VALUES (?)",["a"]);
      controller.abort();
    },controller.signal),{name:"AbortError"});
    assert.equal(db.prepare("SELECT count(*) AS n FROM data").get().n,0);
  }finally{db.close();}
});

test("read mode reaches remote client and rejects mutation attempts even if caught",async()=>{
  const {calls,database}=remote();
  const bounded=new BoundedKnowledgeDatabase(database);
  await bounded.transaction(tx=>tx.query("SELECT 1"),undefined,"read");
  assert.deepEqual(calls,["read",{sql:"SELECT 1",args:[]},"commit","close"]);
  calls.length=0;
  await assert.rejects(database.transaction(async tx=>{
    try{await tx.execute("INSERT INTO data VALUES (1)");}catch{}
  },undefined,"read"),/unavailable/);
  assert.deepEqual(calls,["read","rollback","close"]);
});

test("SQLite read transaction blocks SQL mutations and restores write mode",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE data(value TEXT)");
    const adapter=new SqliteKnowledgeDatabase(db);
    await assert.rejects(adapter.transaction(tx=>tx.query("INSERT INTO data VALUES ('a') RETURNING value"),undefined,"read"),/readonly/i);
    await assert.rejects(adapter.transaction(async tx=>{
      try{await tx.execute("INSERT INTO data VALUES ('b')");}catch{}
    },undefined,"read"),/Read-only/);
    await adapter.transaction(tx=>tx.execute("INSERT INTO data VALUES ('c')"));
    assert.deepEqual(db.prepare("SELECT value FROM data").all().map(row=>row.value),["c"]);
  }finally{db.close();}
});

test("bounded adapter prevents additional provider work after any caught SQL failure",async()=>{
 const calls=[];
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  try{const result=await work({async query(sql){calls.push(sql);throw new Error("provider failure");},async execute(sql){calls.push(sql);return 1;}});calls.push("commit");return result;}
  catch(error){calls.push("rollback");throw error;}
 }});
 await assert.rejects(database.transaction(async tx=>{
  await assert.rejects(tx.query("first"),/provider failure/);
  await assert.rejects(tx.execute("second"),/budget exceeded/);
 }),/budget exceeded/);
 assert.deepEqual(calls,["first","rollback"]);
});
test("bounded adapter drains an unsettled statement and refuses parallel dispatch",async()=>{
 let finish,start;
 const entered=new Promise(resolve=>{start=resolve;});
 const blocked=new Promise(resolve=>{finish=resolve;});
 const calls=[];
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  try{const result=await work({async query(sql){calls.push(sql);start();await blocked;return [];},async execute(sql){calls.push(sql);return 1;}});calls.push("commit");return result;}
  catch(error){calls.push("rollback");throw error;}
 }});
 let first;
 const operation=database.transaction(async tx=>{
  first=tx.query("first");
  void first.catch(()=>{});
  await entered;
  await assert.rejects(tx.execute("second"),/Parallel database/);
 });
 const rejected=assert.rejects(operation,/Unsettled database statement/);
 await entered;
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,["first"]);
 finish();
 await rejected;
 await assert.rejects(first,/budget exceeded/);
 assert.deepEqual(calls,["first","rollback"]);
});
test("bounded adapter enforces exact statement and returned row limits before subsequent dispatch",async()=>{
 const calls=[];
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  try{const result=await work({async query(sql){calls.push(sql);return [{value:1},{value:2}];},async execute(sql){calls.push(sql);return 1;}});calls.push("commit");return result;}
  catch(error){calls.push("rollback");throw error;}
 }},{statements:2,returnedRows:2,affectedRows:2,bytes:1024});
 await assert.rejects(database.transaction(async tx=>{
  assert.equal((await tx.query("first")).length,2);
  await assert.rejects(tx.query("second"),/budget exceeded/);
  await assert.rejects(tx.query("third"),/budget exceeded/);
 }),/budget exceeded/);
 assert.deepEqual(calls,["first","second","rollback"]);
});

test("aggregate transaction and statement budgets count failed attempts across operations",async()=>{
 const calls=[];
 const budget=new DatabaseConsumptionBudget({transactions:3,statements:2,returnedRows:10,affectedRows:10,bytes:1024});
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  calls.push("begin");
  try{const result=await work({async query(sql){calls.push(sql);if(sql==="fail")throw new Error("provider failed");return [];},async execute(){return 1;}});calls.push("commit");return result;}
  catch(error){calls.push("rollback");throw error;}
 }},undefined,budget);
 await assert.rejects(database.transaction(tx=>tx.query("fail")),/provider failed/);
 await database.transaction(tx=>tx.query("ok"),undefined,"read");
 await assert.rejects(database.transaction(tx=>tx.query("blocked")),/Aggregate database budget exhausted/);
 assert.deepEqual(calls,["begin","fail","rollback","begin","ok","commit"]);
});
test("aggregate affected row charges survive rollback and do not block reads",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE data(value TEXT)");
  const budget=new DatabaseConsumptionBudget({transactions:10,statements:10,returnedRows:10,affectedRows:1,bytes:1024});
  const database=new BoundedKnowledgeDatabase(new SqliteKnowledgeDatabase(db),undefined,budget);
  await assert.rejects(database.transaction(async tx=>{
   await tx.execute("INSERT INTO data VALUES ('a')");
   throw new Error("rollback requested");
  }),/rollback requested/);
  await assert.rejects(database.transaction(tx=>tx.execute("INSERT INTO data VALUES ('b')")),/Aggregate database budget exhausted/);
  const rows=await database.transaction(tx=>tx.query("SELECT value FROM data"),undefined,"read");
  assert.equal(rows.length,0);
 }finally{db.close();}
});
test("aggregate returned-row overrun rejects and prevents new acquisition",async()=>{
 let acquisitions=0;
 const budget=new DatabaseConsumptionBudget({transactions:10,statements:10,returnedRows:1,affectedRows:10,bytes:1024});
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  acquisitions++;
  return work({async query(){return [{value:1},{value:2}];},async execute(){return 0;}});
 }},undefined,budget);
 await assert.rejects(database.transaction(tx=>tx.query("SELECT value"),undefined,"read"),/Aggregate database budget exhausted/);
 await assert.rejects(database.transaction(tx=>tx.query("SELECT value"),undefined,"read"),/Aggregate database budget exhausted/);
 assert.equal(acquisitions,1);
});
test("aggregate acquisition allowance is charged before opening a provider transaction",async()=>{
 let acquisitions=0;
 const budget=new DatabaseConsumptionBudget({transactions:1,statements:10,returnedRows:10,affectedRows:10,bytes:1024});
 const database=new BoundedKnowledgeDatabase({async transaction(){acquisitions++;throw new Error("acquisition failed");}},undefined,budget);
 await assert.rejects(database.transaction(async()=>true),/acquisition failed/);
 await assert.rejects(database.transaction(async()=>true),/Aggregate database budget exhausted/);
 assert.equal(acquisitions,1);
});

test("overlapping database requests do not consume provider acquisition allowance",async()=>{
 const calls=[];
 let start,finish;
 const entered=new Promise(resolve=>{start=resolve;});
 const blocked=new Promise(resolve=>{finish=resolve;});
 const budget=new DatabaseConsumptionBudget({transactions:2,statements:10,returnedRows:10,affectedRows:10,bytes:1024});
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  calls.push("begin");
  try{
   const result=await work({async query(sql){calls.push(sql);return [];},async execute(){return 1;}});
   calls.push("commit");
   if(calls.length===3){start();await blocked;}
   return result;
  }finally{calls.push("close");}
 }},undefined,budget);
 const first=database.transaction(tx=>tx.query("first"),undefined,"read");
 try{
  await entered;
  const contenders=await Promise.allSettled(Array.from({length:20},()=>database.transaction(tx=>tx.query("unexpected"),undefined,"read")));
  assert.ok(contenders.every(result=>result.status==="rejected"&&result.reason.code==="UNAVAILABLE"));
  assert.deepEqual(calls,["begin","first","commit"]);
 }finally{finish();await first;}
 await database.transaction(tx=>tx.query("second"),undefined,"read");
 await assert.rejects(database.transaction(tx=>tx.query("third"),undefined,"read"),/Aggregate database budget exhausted/);
 assert.deepEqual(calls,["begin","first","commit","close","begin","second","commit","close"]);
});

test("known write batch bounds reject before provider dispatch under both budgets",async()=>{
 for(const aggregateLimited of [false,true]){
  const calls=[];
  const budget=new DatabaseConsumptionBudget({transactions:10,statements:10,returnedRows:10,affectedRows:aggregateLimited?3:10,bytes:1024});
  const database=new BoundedKnowledgeDatabase({async transaction(work){
   try{const result=await work({async query(){return [];},async execute(sql,args){calls.push(sql);return args.length;}});calls.push("commit");return result;}
   catch(error){calls.push("rollback");throw error;}
  }},{statements:10,returnedRows:10,affectedRows:aggregateLimited?10:3,bytes:1024},budget);
  await assert.rejects(database.transaction(async tx=>{
   await tx.execute("first",[1,2],2);
   await tx.execute("too large",[3,4],2);
  }),error=>error.code==="RESOURCE_LIMIT");
  assert.deepEqual(calls,["first","rollback"]);
  await database.transaction(tx=>tx.execute("fits",[3],1));
  assert.deepEqual(calls,["first","rollback","fits","commit"]);
 }
});
test("unexpected affected row overrun is charged and cannot commit",async()=>{
 const calls=[];
 const budget=new DatabaseConsumptionBudget({transactions:10,statements:10,returnedRows:10,affectedRows:3,bytes:1024});
 const database=new BoundedKnowledgeDatabase({async transaction(work){
  try{const result=await work({async query(){return [];},async execute(sql){calls.push(sql);return 3;}});calls.push("commit");return result;}
  catch(error){calls.push("rollback");throw error;}
 }},undefined,budget);
 await assert.rejects(database.transaction(tx=>tx.execute("unexpected",[],1)),/declared row bound/);
 await assert.rejects(database.transaction(tx=>tx.execute("blocked",[],1)),/Aggregate database budget exhausted/);
 assert.deepEqual(calls,["unexpected","rollback"]);
});
test("missing operation budget dimensions fail closed",()=>{
 assert.throws(()=>new BoundedKnowledgeDatabase({}, {statements:10,returnedRows:10,bytes:1024}),/Invalid database budget/);
});

test("aggregate write overrun does not deny subsequent read-only knowledge access",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE data(value TEXT); INSERT INTO data VALUES ('existing')");
  const budget=new DatabaseConsumptionBudget({transactions:10,statements:10,returnedRows:10,affectedRows:1,bytes:4096});
  const database=new BoundedKnowledgeDatabase(new SqliteKnowledgeDatabase(db),undefined,budget);
  await assert.rejects(database.transaction(tx=>tx.execute("INSERT INTO data VALUES ('a'),('b')")),error=>error.code==="RESOURCE_LIMIT");
  assert.deepEqual(db.prepare("SELECT value FROM data").all().map(row=>row.value),["existing"]);
  await assert.rejects(database.transaction(tx=>tx.execute("INSERT INTO data VALUES ('c')",[],1)),error=>error.code==="RESOURCE_LIMIT");
  for(let i=0;i<2;i++){
   const rows=await database.transaction(tx=>tx.query("SELECT value FROM data"),undefined,"read");
   assert.deepEqual(rows.map(row=>row.value),["existing"]);
  }
 }finally{db.close();}
});


test("cancellation during remote acquisition rolls back before invoking work",async()=>{
  for(const mode of ["read","write"]){
    const controller=new AbortController();
    const calls=[];
    let release,started;
    const entered=new Promise(resolve=>{started=resolve;});
    const blocked=new Promise(resolve=>{release=resolve;});
    const database=new TursoKnowledgeDatabase({async transaction(){
      calls.push("acquire");started();await blocked;
      return {async execute(){calls.push("sql");return {rows:[{foreign_keys:1}],rowsAffected:0};},
        async commit(){calls.push("commit");},async rollback(){calls.push("rollback");},close(){calls.push("close");}};
    }});
    const operation=database.transaction(async()=>{calls.push("work");},controller.signal,mode);
    const rejected=assert.rejects(operation,{name:"AbortError"});
    await entered;controller.abort();release();await rejected;
    assert.deepEqual(calls,["acquire","rollback","close"]);
  }
});
