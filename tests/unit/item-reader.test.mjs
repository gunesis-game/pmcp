import assert from "node:assert/strict";
import {test} from "node:test";
import {ItemReader} from "../../src/markdown/ItemReader.ts";
import {ItemPayload} from "../../src/markdown/ItemPayload.ts";

test("decode literal payload exactly and preserve associations and default rule values",()=>{
  const payload="  café\r\n## Rule: literal\n~~~~\n";
  const wrapper=new ItemPayload().encode(payload);
  assert.equal(new ItemPayload().decode(wrapper),payload);
  const source="# Collection: auth\n\n## Section: login\nContexts: oauth\nRules: pkce\n\n"+wrapper+
    "\n\n## Context: oauth\n\nBackground.\n\n## Rule: pkce\nSchema: default-v1\nSeverity: required\nCondition: Public clients\n\nUse PKCE.\n";
  const result=new ItemReader().read(source);
  assert.equal(result.items.length,3);
  assert.equal(result.items[0].payload,payload);
  assert.equal(result.items[1].payload,"Background.");
  assert.equal(result.items[2].payload,'{"condition":"Public clients","directive":"Use PKCE.","severity":"required"}');
});

test("reject invalid metadata, duplicate definitions and unclosed fences",()=>{
  const reader=new ItemReader();
  for(const body of [
    "## Section: a\nContexts: x\nContexts: y\n\ntext",
    "## Section: a\nUnknown: x\n\ntext",
    "## Section: a\nContexts: x\n\ntext\n\n## Section: a@r1\n\ntext",
    "## Section: a\n\n```js\ncode\n## Context: x",
    "## Section: a@r1\nKeep text: true\n\ntext",
    "# Dependencies (read-only)\n\n## Context: local\n\ntext"
  ]) assert.throws(()=>reader.read("# Collection: a\n\n"+body),undefined,body);
});

test("inline custom rule uses strict JSON and external validation",()=>{
  const source="# Collection: a\n\n## Rule: custom\nSchema: inline\n\n```pmcp-schema\n{\"type\":\"object\",\"required\":[\"x\"]}\n```\n\n```json\n{\"x\":1}\n```\n";
  const result=new ItemReader().read(source);
  assert.equal(result.items[0].payload,'{"x":1}');
  assert.equal(result.items[0].schemaJson,'{"required":["x"],"type":"object"}');
  assert.throws(()=>new ItemReader().read(source.replace('{"x":1}','{"x":1,"x":2}')),/Duplicate/);
});

test("none is reserved for rules, not context names or references",()=>{
  const reader=new ItemReader();
  const markdown="# Collection: a\n\n## Section: b\nContexts: none\nRules: none\n\nText.\n\n## Context: none\n\nBackground.\n";
  const result=reader.read(markdown);
  assert.equal(result.items[0].metadata.contexts,"none");
  assert.equal(result.items[0].metadata.rules,"none");
  assert.equal(result.items[1].reference,"none");
  assert.throws(()=>reader.read(markdown.replace("Rules: none","Rules: none, other")),/Invalid association list/);
  assert.throws(()=>reader.read(markdown.replace("## Context: none","## Rule: none")),/Reserved rule name/);
});
