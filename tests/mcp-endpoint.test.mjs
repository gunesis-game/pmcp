import assert from "node:assert/strict";
import { test } from "node:test";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { ToolBoundary } from "../src/tools/ToolBoundary.ts";
import { ToolCatalog } from "../src/tools/ToolCatalog.ts";

test("official MCP HTTP transport advertises original schemas and preserves Markdown", async () => {
  const markdown = "# Collection: authentication\r\n\r\n## Section: login\r\n\r\nUse **PKCE** — café.\n";
  let writes = 0;
  const endpoint = new McpEndpoint(() => new ToolBoundary(new Map([
    ["write_knowledge", args => {
      writes++;
      assert.equal(args.markdown, markdown);
      return { markdown };
    }]
  ])));
  let id = 0;
  const request = async (method, params = {}) => {
    const response = await endpoint.fetch(new Request("https://pmcp.example/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })
    }));
    assert.equal(response.status, 200);
    const body = await response.text();
    const message = response.headers.get("content-type")?.includes("text/event-stream")
      ? JSON.parse(body.split("\n").find(line => line.startsWith("data: ")).slice(6))
      : JSON.parse(body);
    assert.equal(message.id, id);
    assert.equal(message.error, undefined, body);
    return message.result;
  };
  try {
    const listed = await request("tools/list");
    assert.deepEqual(listed.tools, new ToolCatalog().list());
    const invalid = await request("tools/call", { name: "write_knowledge", arguments: { operation: "create" } });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /^# Error: INVALID_REQUEST/);
    assert.equal(writes, 0);
    const valid = await request("tools/call", { name: "write_knowledge", arguments: { operation: "create", markdown } });
    assert.deepEqual(valid.content, [{ type: "text", text: markdown }]);
    assert.equal(valid.structuredContent, undefined);
    assert.equal(writes, 1);
  } finally {
    await endpoint.close();
  }
});
