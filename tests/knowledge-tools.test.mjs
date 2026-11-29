import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {TursoKnowledgeDatabase} from "../src/storage/TursoKnowledgeDatabase.ts";
import {KnowledgeTools} from "../src/tools/KnowledgeTools.ts";
import {ToolBoundary} from "../src/tools/ToolBoundary.ts";
import {RateLimiter} from "../src/security/RateLimiter.ts";

test("five public operations share the same scope and knowledge boundary",async()=>{
 const db=new DatabaseSync(":memory:");

 try{
  const adapter=new SqliteKnowledgeDatabase(db);
  db.exec(readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8"));
  const tools=new KnowledgeTools(adapter);
  const guide=readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
  const limiter=new RateLimiter();
  const writer={principal:"writer",scopes:["pmcp:write"]};
  const reader={principal:"other",scopes:["pmcp:read"]};
  const write=new ToolBoundary(tools.handlersFor(writer),{...writer,limiter});
  const read=new ToolBoundary(tools.handlersFor(reader),{...reader,limiter});
  const text=result=>result.content[0].text;
  assert.equal(read.listTools().tools.length,5);
  assert.match(text(await read.callTool("search_guide")),/# PMCP Search Guide/);
  const args={operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nOAuth login.\n\n## Context: oauth\n\nBackground.\n"};
  const written=await write.callTool("write_knowledge",args);
  assert.match(text(written),/# Written: auth@/);
  assert.match(text(written),/— 12 bytes/);
  assert.equal(written.isError,undefined);
  assert.equal(text(await write.callTool("write_guide")),guide);
  assert.match(text(await read.callTool("write_guide")),/FORBIDDEN/);
  assert.match(text(await read.callTool("search_knowledge",{query:"OAuth"})),/auth#section\/login/);
  const retrieved=text(await read.callTool("get_knowledge",{references:["auth"]}));
  assert.match(retrieved,/OAuth login/);
  assert.match(text(await write.callTool("write_knowledge",{operation:"update",markdown:retrieved})),/# Unchanged/);
  assert.match(text(await read.callTool("write_knowledge",args)),/FORBIDDEN/);
  assert.match(text(await write.callTool("get_knowledge",{references:["auth"]})),/FORBIDDEN/);
  assert.match(text(await read.callTool("get_knowledge",{references:["missing"]})),/NOT_FOUND/);
  assert.match(text(await write.callTool("write_knowledge",args)),/CONFLICT/);
 }finally{db.close();}
});

test("uncertain remote publication reaches public tool feedback without leaking provider errors",async()=>{
 const calls=[];
 const database=new TursoKnowledgeDatabase({async transaction(mode){
  calls.push(mode);
  return {
   async execute({sql}){return {rows:sql==="PRAGMA foreign_keys"?[{foreign_keys:1}]:[],rowsAffected:1};},
   async commit(){calls.push("commit");throw new Error("private provider details");},
   async rollback(){calls.push("rollback");},
   close(){calls.push("close");}
  };
 }});
 const writer={principal:"writer",scopes:["pmcp:write"]};
 const tools=new KnowledgeTools(database);
 const boundary=new ToolBoundary(tools.handlersFor(writer),{...writer,limiter:new RateLimiter()});
 const args={operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nOAuth login.\n\n## Context: oauth\n\nBackground.\n"};
 const result=await boundary.callTool("write_knowledge",args);
 assert.equal(result.isError,true);
 assert.equal(result.content[0].text,"# Error: UNAVAILABLE\n\nProblem: Database publication outcome uncertain; verify current knowledge before retrying.\n");
 assert.deepEqual(calls,["write","commit","rollback","close"]);
 const retry=await boundary.callTool("write_knowledge",args);
 assert.equal(retry.isError,true);
 assert.deepEqual(calls,["write","commit","rollback","close"]);
});
