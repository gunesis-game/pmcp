import packageMetadata from "../package.json" with { type: "json" };
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { ToolCatalog } from "../src/tools/ToolCatalog.ts";

test("official MCP HTTP transport advertises original schemas and preserves Markdown", async () => {
  const markdown = "# Collection: authentication\r\n\r\n## Section: login\r\n\r\nUse **PKCE** — café.\n";
  let writes = 0;
  const endpoint = new McpEndpoint({ concurrency: new ConcurrencyLimiter(),
    limiter: new RateLimiter(),
    metadata: () => undefined, hosts: ["pmcp.example"], origins: [],
    authenticate: async () => ({ principal: "alice", scopes: ["pmcp:read", "pmcp:write"] }),
    handlersFor: () => new Map([
    ["get_knowledge", () => ({ markdown })],
    ["write_knowledge", args => {
      writes++;
      assert.equal(args.markdown, markdown);
      return { markdown };
    }]
  ]) });
  let id = 0;
  const request = async (method, params = {}) => {
    const response = await endpoint.fetch(new Request("https://pmcp.example/mcp", {
      method: "POST",
      headers: {
        "Host": "pmcp.example",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })
    }), "verified-peer");
    assert.equal(response.status, 200);
    const body = await response.text();
    const message = response.headers.get("content-type")?.includes("text/event-stream")
      ? JSON.parse(body.split("\n").find(line => line.startsWith("data: ")).slice(6))
      : JSON.parse(body);
    assert.equal(message.id, id);
    assert.equal(message.error, undefined, body);
    return message.result;
  };
  {
    const initialized = await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "pmcp-regression", version: "1" }
    });
    assert.equal(initialized.protocolVersion, "2025-11-25");
    assert.equal(initialized.serverInfo.name, "pmcp");
    assert.equal(initialized.serverInfo.version, packageMetadata.version);
    assert.ok(initialized.capabilities.tools);
    const listed = await request("tools/list");
    assert.deepEqual(listed.tools, new ToolCatalog().list());
    const invalid = await request("tools/call", { name: "write_knowledge", arguments: { operation: "create" } });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /^# Error: INVALID_REQUEST/);
    assert.equal(writes, 0);
    const valid = await request("tools/call", { name: "write_knowledge", arguments: { operation: "create", markdown } });
    assert.equal(valid.isError, undefined);
    assert.equal(valid.content[0].text, markdown);
    const read = await request("tools/call", { name: "get_knowledge", arguments: { references: ["authentication"] } });
    assert.deepEqual(read.content, [{ type: "text", text: markdown }]);
    assert.equal(read.structuredContent, undefined);
    assert.equal(writes, 1);
  }
});

test("aborted stalled MCP request cancels body before dispatch",async()=>{
  let started,cancelled=false,dispatched=false;
  const reading=new Promise(resolve=>{started=resolve;});
  const body=new ReadableStream({pull(){started();},cancel(){cancelled=true;}},{highWaterMark:0});
  const controller=new AbortController();
  const endpoint=new McpEndpoint({
    concurrency:new ConcurrencyLimiter(),limiter:new RateLimiter(),
    metadata:()=>undefined,hosts:["pmcp.example"],origins:[],
    authenticate:async()=>({principal:"alice",scopes:["pmcp:read"]}),
    handlersFor:()=>{dispatched=true;return new Map();}
  });
  const request=new Request("https://pmcp.example/mcp",{
    method:"POST",headers:{"Host":"pmcp.example","Content-Type":"application/json"},
    body,duplex:"half",signal:controller.signal
  });
  const pending=endpoint.fetch(request,"verified-peer");
  await reading;
  controller.abort();
  const response=await pending;
  assert.equal(response.status,400);
  assert.equal(cancelled,true);
  assert.equal(body.locked,false);
  assert.equal(dispatched,false);
});
