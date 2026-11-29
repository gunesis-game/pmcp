import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { GuideConsultation } from "../src/security/GuideConsultation.ts";
import { SqliteGuideDeliveryStore } from "../src/security/SqliteGuideDeliveryStore.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { MemoryRateLimitStore } from "../src/security/MemoryRateLimitStore.ts";

const guide = readFileSync(new URL("../guides/write-guide.md",import.meta.url),"utf8");
const markdown = "# Collection: authentication\r\n\r\n## Section: login\r\n\r\nUse **PKCE** — café.\n";
const args = {operation:"create",markdown};
const scope = {transport:"mcp",principal:"alice",credentialId:"credential-a",sessionId:"verified-session"};
const quota = () => ({limiter:new RateLimiter(new MemoryRateLimitStore()),principal:"alice",scopes:["pmcp:write"]});
const content = result => result.content[0].text;

test("write dispatch requires proof and preserves exact Markdown after consultation", async () => {
  const store = new SqliteGuideDeliveryStore(":memory:");
  const policy = new GuideConsultation(store,guide,"1.1");
  let writes = 0;
  const handlers = new Map([
    ["write_guide",()=>{ throw new Error("must not delegate the guide"); }],
    ["write_knowledge",input=>{ writes++; assert.equal(input.markdown,markdown); return {markdown}; }]
  ]);
  try {
    const boundary = new ToolBoundary(handlers,quota(),{policy,scope});
    const invalid = await boundary.callTool("write_knowledge",{operation:"create"});
    assert.match(content(invalid),/INVALID_REQUEST/);
    assert.equal(await store.has(scope,"1.1"),false);
    const first = await boundary.callTool("write_knowledge",args);
    assert.equal(first.isError,true);
    assert.match(content(first),/^# Error: GUIDE_REQUIRED/);
    assert.ok(content(first).endsWith(guide));
    assert.equal(writes,0);
    const allowed = await boundary.callTool("write_knowledge",args);
    assert.deepEqual(allowed.content,[{type:"text",text:markdown}]);
    assert.equal(writes,1);
    const otherScope = {...scope,sessionId:"new-session"};
    const other = new ToolBoundary(handlers,quota(),{policy,scope:otherScope});
    assert.equal(content(await other.callTool("write_guide")),guide);
    assert.equal(await store.has(otherScope,"1.1"),true);
    await store.invalidateSession(scope);
    assert.match(content(await boundary.callTool("write_knowledge",args)),/GUIDE_REQUIRED/);
    assert.equal(writes,1);
    const newCredential = new ToolBoundary(handlers,quota(),{policy,scope:{...scope,credentialId:"credential-b"}});
    assert.match(content(await newCredential.callTool("write_knowledge",args)),/GUIDE_REQUIRED/);
    assert.equal(writes,1);
    const unverified = new ToolBoundary(handlers,quota());
    for (const name of ["write_guide","write_knowledge"]) {
      assert.match(content(await unverified.callTool(name,name==="write_guide"?{}:args)),/UNAVAILABLE/);
    }
    assert.throws(()=>new ToolBoundary(handlers,quota(),{policy,scope:{...scope,principal:"bob"}}),/principal/);
    const reader = new ToolBoundary(handlers,{...quota(),scopes:["pmcp:read"]},{policy,scope});
    assert.match(content(await reader.callTool("write_guide")),/FORBIDDEN/);
  } finally { store.close(); }
  const closed = new ToolBoundary(handlers,quota(),{policy,scope});
  assert.match(content(await closed.callTool("write_knowledge",args)),/UNAVAILABLE/);
  assert.equal(writes,1);
});
