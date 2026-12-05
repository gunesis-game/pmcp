import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {BundledGuides} from "../../src/tools/BundledGuides.ts";
test("bundled public guides exactly match canonical Markdown bytes",()=>{
  for(const [name,guide] of [["search",BundledGuides.search],["write",BundledGuides.write]]){
    assert.deepEqual(Buffer.from(guide,"utf8"),readFileSync(new URL("../../guides/"+name+"-guide.md",import.meta.url)));
    assert.ok(Buffer.byteLength(guide)<=4096);
  }
});
