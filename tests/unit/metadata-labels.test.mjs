import assert from "node:assert/strict";
import {test} from "node:test";
import {MetadataLabels} from "../../src/markdown/MetadataLabels.ts";

test("canonical metadata policy cannot be mutated by consumers",()=>{
  const labels=MetadataLabels.forKind("section");
  labels.push("unexpected");
  assert.equal(MetadataLabels.known("unexpected"),false);
  assert.deepEqual(MetadataLabels.forKind("section"),["contexts","rules","same text as","keep text","already held","reuse"]);
});

test("metadata labels preserve canonical order and spelling",()=>{
  assert.deepEqual(MetadataLabels.forKind("collection"),["selection","contexts"]);
  assert.deepEqual(MetadataLabels.forKind("context"),["rules","same text as","keep text","already held"]);
  assert.deepEqual(MetadataLabels.forKind("rule"),["schema","severity","condition","already held"]);
  assert.deepEqual(MetadataLabels.forKind("dependencies"),[]);
  for(const kind of ["collection","section","context","rule"]){
    for(const label of MetadataLabels.forKind(kind)){
      assert.equal(MetadataLabels.known(label),true);
      assert.equal(MetadataLabels.display(label).toLowerCase(),label);
    }
  }
});
