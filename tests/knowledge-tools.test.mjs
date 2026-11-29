import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../src/storage/SqliteKnowledgeDatabase.ts";
import {KnowledgeTools} from "../src/tools/KnowledgeTools.ts";
import {ToolBoundary} from "../src/tools/ToolBoundary.ts";
import {GuideConsultation} from "../src/security/GuideConsultation.ts";
import {SqliteGuideDeliveryStore} from "../src/security/SqliteGuideDeliveryStore.ts";
import {RateLimiter} from "../src/security/RateLimiter.ts";
import {MemoryRateLimitStore} from "../src/security/MemoryRateLimitStore.ts";

test("five public operations share the same scope, consultation and knowledge boundary",async()=>{
 const db=new DatabaseSync(":memory:");
 const guideStore=new SqliteGuideDeliveryStore(":memory:");
 try{
  const adapter=new SqliteKnowledgeDatabase(db);
  db.exec(readFileSync(new URL("../src/storage/knowledge-v1.sql",import.meta.url),"utf8"));
  const tools=new KnowledgeTools(adapter);
  const guide=readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
  const policy=new GuideConsultation(guideStore,guide,"1.1");
  const limiter=new RateLimiter(new MemoryRateLimitStore());
  const scope={transport:"mcp",principal:"writer",credentialId:"credential",sessionId:"session"};
  const writer={principal:"writer",scopes:["pmcp:write"]};
  const reader={principal:"other",scopes:["pmcp:read"]};
  const write=new ToolBoundary(tools.handlersFor(writer),{...writer,limiter},{policy,scope});
  const read=new ToolBoundary(tools.handlersFor(reader),{...reader,limiter});
  const text=result=>result.content[0].text;
  assert.equal(read.listTools().tools.length,5);
  assert.match(text(await read.callTool("search_guide")),/# PMCP Search Guide/);
  const args={operation:"create",markdown:"# Collection: auth\nContexts: oauth\n\n## Section: login\n\nOAuth login.\n\n## Context: oauth\n\nBackground.\n"};
  assert.match(text(await write.callTool("write_knowledge",args)),/GUIDE_REQUIRED/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM collections").get().n,0);
  assert.equal(text(await write.callTool("write_guide")),guide);
  const written=await write.callTool("write_knowledge",args);
  assert.match(text(written),/# Written: auth@/);
  assert.match(text(written),/— 12 bytes/);
  assert.equal(written.isError,undefined);
  assert.match(text(await read.callTool("search_knowledge",{query:"OAuth"})),/auth#section\/login/);
  const retrieved=text(await read.callTool("get_knowledge",{references:["auth"]}));
  assert.match(retrieved,/OAuth login/);
  assert.match(text(await write.callTool("write_knowledge",{operation:"update",markdown:retrieved})),/# Unchanged/);
  assert.match(text(await read.callTool("write_knowledge",args)),/FORBIDDEN/);
  assert.match(text(await write.callTool("get_knowledge",{references:["auth"]})),/FORBIDDEN/);
  assert.match(text(await read.callTool("get_knowledge",{references:["missing"]})),/NOT_FOUND/);
  assert.match(text(await write.callTool("write_knowledge",args)),/CONFLICT/);
 }finally{guideStore.close();db.close();}
});
