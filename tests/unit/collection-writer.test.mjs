import assert from "node:assert/strict";
import { test } from "node:test";
import { CollectionWriter } from "../../src/markdown/CollectionWriter.ts";
import { ItemReader } from "../../src/markdown/ItemReader.ts";
import { ItemPayload } from "../../src/markdown/ItemPayload.ts";

const reader=new ItemReader(),writer=new CollectionWriter();
test("canonical collection retains selection, order, associations and dependencies",()=>{
  const input="# Collection: auth@r1\nSelection: all\n\n## Section: login@r2\nRules: pkce\nContexts: oauth\n\nUse PKCE.\n\n## Context: oauth@r1\n\nOAuth background.\n\n## Rule: pkce@r1\nSchema: default-v1\nSeverity: required\nCondition: Public clients\n\nUse PKCE.\n\n# Dependencies (read-only)\n\n## Context: other#context/history@r2\n\nHistorical background.\n";
  const output=writer.write(reader.read(input));
  assert.match(output,/Contexts: oauth\nRules: pkce\n\nUse PKCE\./);
  assert.deepEqual(reader.read(output),reader.read(input));
  assert.equal(writer.write(reader.read(output)),output);
});
test("ambiguous or whitespace-sensitive information round trips exactly",()=>{
  for(const payload of ["", "  café\r\n", "Contexts: literal", "## Rule: literal\ntext", "  ~~~~\n## Section: literal\n", "x\r~~~\r", "line\n\n"]) {
    const source="# Collection: a\n\n## Context: b\n\n"+new ItemPayload().encode(payload)+"\n";
    const document=reader.read(source);
    assert.equal(document.items[0].payload,payload);
    const output=writer.write(document);
    assert.equal(reader.read(output).items[0].payload,payload);
    assert.equal(writer.write(reader.read(output)),output);
  }
});
test("canonical rule JSON, pinned schema and body stubs survive round trips",()=>{
  const input="# Collection: a@r1\n\n## Rule: custom\nSchema: inline\n\n```pmcp-schema\n{\"type\":\"object\"}\n```\n\n```json\n{\"z\":1,\"a\":2}\n```\n\n## Rule: pinned@r1\nSchema: a#rule/custom@r1\n\n```json\n{\"x\":1}\n```\n\n## Section: b@r1\nKeep text: true\n";
  const document=reader.read(input),output=writer.write(document);
  assert.deepEqual(reader.read(output),document);
  assert.match(output,/\{"a":2,"z":1\}/);
});
test("default JSON rule falls back when projection is ambiguous",()=>{
  const input="# Collection: a\n\n## Rule: rule\nSchema: default-v1\n\n```json\n"+JSON.stringify({condition:"line\nline",directive:"  text",severity:"required"})+"\n```\n";
  const document=reader.read(input);
  assert.deepEqual(reader.read(writer.write(document)),document);
});
