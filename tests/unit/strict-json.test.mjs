import assert from "node:assert/strict";
import { test } from "node:test";
import { StrictJson } from "../../src/schema/StrictJson.ts";
import { RuleValidator } from "../../src/schema/RuleValidator.ts";

test("canonical JSON sorts all keys lexically, preserves array order and Unicode",()=>{
  const json = new StrictJson();
  const value = json.decode('{"z":[3,1,2],"2":2,"10":10,"a":{"z":"café","a":"\\r\\n"}}');
  const canonical = '{"10":10,"2":2,"a":{"a":"\\r\\n","z":"café"},"z":[3,1,2]}';
  assert.equal(json.encode(value),canonical);
  assert.equal(json.encode(json.decode(canonical)),canonical);
  assert.equal(json.encode(json.decode('{"x":1.00e-1}')),'{"x":0.1}');
});

test("reject duplicate decoded keys, lossy numbers, invalid Unicode and malformed JSON",()=>{
  const json = new StrictJson();
  for (const input of ['{"a":1,"a":2}','{"a":1,"\\u0061":2}','{"x":[{"a":1,"a":2}]}',
    '{"x":9007199254740993}','{"x":0.10000000000000001}','{"x":1e-999}','{"x":1e999}',
    '{"x":-0}','{"x":"\\ud800"}','{"\\ud800":1}','{"x":01}','{"x":1,}','{"x":NaN}']) {
    assert.throws(()=>json.decode(input),undefined,input);
  }
  assert.throws(()=>json.decode("[".repeat(65)+"0"+"]".repeat(65)),/nesting/);
  assert.throws(()=>json.encode({x:undefined}));
  assert.throws(()=>json.encode({x:Infinity}));
  assert.throws(()=>json.encode([,1]));
  assert.throws(()=>json.encode({get x(){throw new Error("must not invoke");}}),/JSON object value/);
  assert.throws(()=>json.decode('{"x":"é"}',8),/limit/);
});

test("rule decoders use canonical JSON before publication",()=>{
  const rules = new RuleValidator();
  const result = rules.decodeCustom('{"type":"object","properties":{"x":{"type":"number"}}}','{"x":1.0}');
  assert.equal(result.json,'{"x":1}');
  assert.equal(result.schemaJson,'{"properties":{"x":{"type":"number"}},"type":"object"}');
  assert.throws(()=>rules.decodeCustom('{"type":"object","type":"array"}','{}'),/Duplicate/);
  assert.throws(()=>rules.decodeCustom('{"type":"object"}','{"x":1,"x":2}'),/Duplicate/);
  assert.equal(rules.decodeDefaultJson('{"severity":"required","directive":"Keep  spaces","condition":"a"}').json,
    '{"condition":"a","directive":"Keep  spaces","severity":"required"}');
});
