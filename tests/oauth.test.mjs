import assert from "node:assert/strict";
import { test } from "node:test";
import { OAuthGate } from "../src/security/OAuthGate.ts";
import { OAuthTokenVerifier } from "../src/security/OAuthTokenVerifier.ts";
import { McpEndpoint } from "../src/transport/McpEndpoint.ts";
import { RateLimiter } from "../src/security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../src/security/ConcurrencyLimiter.ts";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

const resource = new URL("https://pmcp.example/mcp");
const issuer = "https://auth.example";
const metadata = { resourceServerUrl: resource, oauthMetadata: { issuer } };

test("standard OAuth discovery and bearer challenges; protected reads and writes", async () => {
  const gate = new OAuthGate(metadata, { async verifyAccessToken(token) {
    if (!["reader", "writer", "none", "wrong"].includes(token)) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token");
    return { token, clientId: "client", expiresAt: Date.now()/1000 + 60,
      resource: token === "wrong" ? new URL("https://other.example") : resource,
      extra: { principal: "alice" },
      scopes: token === "reader" ? ["pmcp:read"] : token === "writer" ? ["pmcp:write"] : [] };
  } });
  let reads = 0, writes = 0;
  const endpoint = new McpEndpoint({
    limiter: new RateLimiter(),
    concurrency: new ConcurrencyLimiter(),
    metadata: request => gate.metadata(request), authenticate: request => gate.authenticate(request),
    hosts: ["pmcp.example"], origins: [],
    handlersFor: () => new Map([
      ["get_knowledge", () => { reads++; return { markdown: "private knowledge" }; }],
      ["write_knowledge", () => { writes++; return { markdown: "written" }; }]
    ])
  });
  const discovery = await endpoint.fetch(new Request("https://pmcp.example/.well-known/oauth-protected-resource/mcp",
    { headers: { Host: "pmcp.example", Origin: "https://client.example" } }), "peer");
  assert.equal(discovery.status, 200);
  assert.deepEqual((await discovery.json()).authorization_servers, [issuer]);
  const call = (token, name = "get_knowledge") => endpoint.fetch(new Request(resource, {
    method: "POST", headers: { Host: "pmcp.example", "Content-Type": "application/json",
      Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25",
      ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name,
      arguments: name === "get_knowledge" ? { references: ["secret"] } : { operation: "create", markdown: "# Collection: secret" } } })
  }), "peer");
  const denied = await call();
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("WWW-Authenticate"), /resource_metadata=/);
  assert.equal((await call("wrong")).status, 401);
  assert.match(await (await call("none")).text(), /FORBIDDEN/);
  assert.match(await (await call("writer")).text(), /FORBIDDEN/);
  assert.match(await (await call("reader", "write_knowledge")).text(), /FORBIDDEN/);
  assert.equal(reads, 0); assert.equal(writes, 0);
  const read = await call("reader");
  assert.match(await read.text(), /private knowledge/);
  assert.equal(read.headers.get("Cache-Control"), "no-store");
  assert.match(await (await call("writer", "write_knowledge")).text(), /written/);
  assert.equal(reads, 1); assert.equal(writes, 1);
});

test("JWT verifier rejects malformed tokens before JWKS lookup and insecure configuration", async () => {
  const verifier = new OAuthTokenVerifier({ introspection: { active: async () => true }, issuer, resource: resource.href, jwksUri: issuer + "/keys" });
  await assert.rejects(verifier.verifyAccessToken("not-a-jwt"), /Invalid access token/);
  assert.throws(() => new OAuthTokenVerifier({ introspection: { active: async () => true }, issuer, resource: resource.href, jwksUri: "http://auth.example/keys" }), /HTTPS/);
});

test("OAuth gate normalizes verifier outages to sanitized 503 without changing credential denials",async()=>{
 const gate=new OAuthGate(metadata,{async verifyAccessToken(token){
  if(token==="invalid")throw new OAuthError(OAuthErrorCode.InvalidToken,"Invalid access token");
  throw new OAuthError(OAuthErrorCode.ServerError,"private provider detail");
 }});
 const auth=token=>gate.authenticate(new Request(resource,{headers:{Authorization:"Bearer "+token}}));
 const unavailable=await auth("outage");
 assert.equal(unavailable.status,503);
 assert.equal(unavailable.headers.get("Cache-Control"),"no-store");
 assert.equal(unavailable.headers.get("WWW-Authenticate"),null);
 assert.deepEqual(await unavailable.json(),{error:"server_error",error_description:"Authentication unavailable"});
 const invalid=await auth("invalid");
 assert.equal(invalid.status,401);
 assert.match(invalid.headers.get("WWW-Authenticate"),/resource_metadata=/);
});
