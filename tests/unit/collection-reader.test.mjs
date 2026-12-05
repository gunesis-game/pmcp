import assert from "node:assert/strict";
import { test } from "node:test";
import { CollectionReader } from "../../src/markdown/CollectionReader.ts";

const reader = new CollectionReader();
const body = "# Collection: authentication@r8\nSelection: all\n\n## Section: login@r3\nContexts: oauth2\n\n## Notes\n\n\x60\x60\x60markdown\n## Section: fake\n\x60\x60\x60\n";

test("uses CommonMark root headings and preserves source offsets", () => {
  const result = reader.read(body);
  assert.equal(result.source, body);
  assert.equal(result.selection, "all");
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(result.source.slice(item.start, item.end), "## Section: login@r3");
});

test("unwraps a single closed outer fence without rewriting interior", () => {
  const outer = "\x60\x60\x60\x60markdown\n" + body + "\n\x60\x60\x60\x60";
  assert.equal(reader.read(outer).source, body);
});

test("rejects an unclosed wrapper and multiple editable collections", () => {
  assert.throws(() => reader.read("\x60\x60\x60markdown\n# Collection: a"), /fence/);
  assert.throws(() => reader.read("# Collection: a\n\n# Collection: b"), /one editable/);
});

test("fenced literal data and read-only dependencies are not editable section headings", () => {
  const source = "# Collection: a\n\n## Section: x\n\n~~~pmcp-payload\n## Section: fake\n~~~\n\n# Dependencies (read-only)\n\n## Context: b#context/c@r2\n\nText";
  assert.deepEqual(reader.read(source).items.map(item => item.kind), ["section", "dependencies", "context"]);
});

test("ordinary Markdown and enclosing fences preserve the same source",()=>{
  // Exercise both lexical paths without depending on implementation counters.
  const plain="\n# Collection: a\n\n## Context: c\n\nText";
  assert.equal(reader.read(plain).source,plain);
  const fenced="~~~~markdown\n"+plain+"\n~~~~";
  assert.equal(reader.read(fenced).source,plain);
  assert.throws(()=>reader.read(fenced+"\n\nOutside"),/surrounding code fence/);
});
