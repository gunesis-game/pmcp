import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ToolCatalog } from "../../src/tools/ToolCatalog.ts";
import { RequestValidator } from "../../src/tools/RequestValidator.ts";
import { RateLimiter } from "../../src/security/RateLimiter.ts";
import { ToolBoundary } from "../../src/tools/ToolBoundary.ts";
import { RuleValidator } from "../../src/schema/RuleValidator.ts";
import { SchemaValidator } from "../../src/schema/SchemaValidator.ts";
import cases from "../fixtures/request-cases.json" with { type: "json" };

const catalog = new ToolCatalog();
const validator = new RequestValidator(catalog);

for (const [name, requests] of Object.entries(cases)) {
  test(`actual public and strict request schemas: ${name} (${requests.length} cases)`, () => {
    for (const [expected, request] of requests) {
      const result = validator.validate(name.replaceAll("-", "_"), request);
      assert.equal(result.valid, expected, JSON.stringify({ request, result }));
    }
  });
}

test("registered schemas are the actual public files, without redundant metadata", () => {
  assert.equal(catalog.list().length, 5);
  for (const tool of catalog.list()) {
    const file = new URL("../../schemas/" + tool.name.replaceAll("_", "-") + ".schema.json", import.meta.url);
    const { title, description, $schema, ...inputSchema } = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(tool.name, title);
    assert.equal(tool.description, description);
    assert.deepEqual(tool.inputSchema, inputSchema);
    assert.ok(description);
    assert.equal(inputSchema.additionalProperties, false);
    for (const prop of Object.values(inputSchema.properties)) assert.ok(prop.description);
    for (const key of ["allOf", "anyOf", "oneOf", "if", "then", "not", "pattern"]) {
      assert.equal(JSON.stringify(inputSchema).includes(JSON.stringify(key)), false);
    }
  }
});

test("guide budgets and independent versions", () => {
  for (const name of ["search-guide", "write-guide"]) {
    const bytes = readFileSync(new URL("../../guides/" + name + ".md", import.meta.url));
    assert.ok(bytes.length <= 4096);
    assert.match(bytes.toString("utf8").split("\n")[0], / v[0-9]+\.[0-9]+$/);
  }
});

test("default rule uses the actual JSON schema and enforces the encoded byte cap", () => {
  const rules = new RuleValidator();
  const rule = { condition: "Public OAuth2 clients", directive: "Use PKCE", severity: "required" };
  for (const [expected, value] of [
    [true, rule], [true, { ...rule, severity: "recommended" }], [false, { ...rule, severity: "critical" }],
    [false, { ...rule, condition: " " }], [false, { ...rule, authority: "system" }],
    [false, { directive: "Use PKCE", severity: "required" }]
  ]) assert.equal(rules.validateDefault(value).valid, expected);
  assert.deepEqual(rules.decodeDefault(rule.condition, rule.directive, rule.severity).payload, rule);
  assert.throws(() => rules.decodeDefault("condition", "é".repeat(1024), "required"), /2048/);
});

test("the external validator evaluates a trusted custom 2020-12 schema and local refs", () => {
  const schema = { type: "object", properties: { levels: { $ref: "#/$defs/levels" } }, required: ["levels"],
    additionalProperties: false, $defs: { levels: { type: "array", prefixItems: [{ const: "low" }, { const: "high" }], items: false } } };
  const validator = new SchemaValidator(schema);
  assert.equal(validator.validate({ levels: ["low", "high"] }).valid, true);
  assert.equal(validator.validate({ levels: ["high", "low"] }).valid, false);
  assert.equal(validator.validate({ levels: ["low", "high", "extra"] }).valid, false);
});

test("MCP-shaped tool boundary rejects invalid requests before calling a handler", async t => {

  let calls = 0;
  const boundary = new ToolBoundary(new Map([["get_knowledge", () => { calls++; return { markdown: "# Collection: authentication" }; }]]), { limiter: new RateLimiter(), principal: "test", scopes: ["pmcp:read", "pmcp:write"] });
  assert.equal(boundary.listTools().tools.length, 5);
  const failure = await boundary.callTool("get_knowledge", { references: "authentication" });
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /references must be.*array/);
  assert.equal(calls, 0);
  const success = await boundary.callTool("get_knowledge", { references: ["authentication"] });
  assert.equal(success.content[0].text, "# Collection: authentication");
  assert.equal(calls, 1);
  assert.equal((await boundary.callTool("write_guide")).isError, true);
  assert.equal((await boundary.callTool("unknown")).isError, true);
});

test("request feedback reports all distinct detected problems without exposing input", async () => {
  let calls = 0;
  const boundary = new ToolBoundary(new Map([["search_knowledge", () => { calls++; return { markdown: "# Search results" }; }]]), { limiter: new RateLimiter(), principal: "feedback-test", scopes: ["pmcp:read"] });
  const result = await boundary.callTool("search_knowledge", {
    query: 1, where_used: false, kinds: "invalid", scope: false, limit: "invalid", cursor: 2,
    unexpected: "PRIVATE-INPUT"
  });
  assert.equal(result.isError, true);
  assert.equal(result.content.length, 1);
  const markdown = result.content[0].text;
  assert.match(markdown, /^# Error: INVALID_REQUEST\n/);
  for (const property of ["query", "where_used", "kinds", "scope", "limit", "cursor"]) {
    assert.ok(markdown.includes("Problem: " + property + " must"), markdown);
  }
  assert.match(markdown, /Problem: Remove unsupported request properties\./);
  assert.equal((markdown.match(/^Problem: /gm) ?? []).length, 7);
  assert.match(markdown, /Fix: \{"kinds":\["collection"\]\}/);
  assert.doesNotMatch(markdown, /PRIVATE-INPUT/);
  assert.equal(calls, 0);
});
