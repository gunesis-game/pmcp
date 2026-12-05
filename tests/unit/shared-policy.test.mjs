import assert from "node:assert/strict";
import {test} from "node:test";
import {KnowledgeTables} from "../../src/storage/KnowledgeTables.ts";
import {TransportLimits} from "../../src/transport/TransportLimits.ts";

test("SQL identifiers cannot be modified through shared mappings",()=>{
  const tables=KnowledgeTables.items;
  assert.throws(()=>{tables.section.revision="unexpected";},TypeError);
  assert.throws(()=>{tables.section=tables.rule;},TypeError);
  assert.throws(()=>{KnowledgeTables.items={};},TypeError);
  assert.equal(KnowledgeTables.items.section.revision,"section_revisions");
});

test("transport byte budgets cannot be reassigned",()=>{
  assert.throws(()=>{TransportLimits.requestBytes=Infinity;},TypeError);
  assert.throws(()=>{TransportLimits.responseBytes=Infinity;},TypeError);
  assert.equal(TransportLimits.requestBytes,262144);
  assert.equal(TransportLimits.responseBytes,1048576);
});
