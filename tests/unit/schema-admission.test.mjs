import assert from "node:assert/strict";
import { test } from "node:test";
import { SchemaAdmission } from "../../src/schema/SchemaAdmission.ts";
import { RuleValidator } from "../../src/schema/RuleValidator.ts";

test("custom rules use external validation after schema admission", () => {
  const schema = {type:"object",properties:{levels:{$ref:"#/$defs/levels"}},required:["levels"],additionalProperties:false,
    $defs:{levels:{type:"array",prefixItems:[{const:"low"},{const:"high"}],items:false}}};
  const rules = new RuleValidator();
  assert.equal(rules.validateCustom(schema,{levels:["low","high"]}).valid,true);
  assert.equal(rules.validateCustom(schema,{levels:["high","low"]}).valid,false);
  assert.equal(rules.validateCustom(schema,{levels:["low","high","extra"]}).valid,false);
  assert.throws(()=>rules.validateCustom(schema,{levels:["x".repeat(2048)]}),/2048/);
});

test("unsafe or unsupported custom schemas fail closed", () => {
  const admission = new SchemaAdmission();
  for (const schema of [
    {$ref:"https://example.invalid/schema"},{$ref:"#"},{$dynamicRef:"#x"},{$id:"https://example.invalid"},
    {pattern:"(a+)+$"},{patternProperties:{"(a+)+$":{type:"string"}}},{format:"email"},
    {anyOf:[{type:"string"},{type:"object"}]},{$ref:"#/$defs/missing"},
    {$defs:{a:{$ref:"#/$defs/a"}}},{$defs:{a:{$ref:"#/$defs/b"},b:{$ref:"#/$defs/a"}}},
    {type:"bogus"},{required:["a","a"]},{maxLength:-1},{multipleOf:0},{items:[]},
    JSON.parse('{"properties":{"__proto__":{"type":"string"}}}'),
    {description:"x".repeat(8193)}, {enum:Array.from({length:65},(_,i)=>i)}
  ]) assert.throws(()=>admission.admit(schema),undefined,JSON.stringify(schema));
  const cycle={};cycle.properties={self:cycle};
  assert.throws(()=>admission.admit(cycle),/JSON tree/);
  let deep={type:"string"};
  for(let i=0;i<30;i++) deep={items:deep};
  assert.throws(()=>admission.admit(deep),/complexity/);
});

test("repeated acyclic references cannot amplify evaluation without bound",()=>{
  const defs={a:{type:"string"}};
  for(const [name,previous] of [["b","a"],["c","b"],["d","c"],["e","d"],["f","e"],["g","f"],["h","g"],["i","h"]]){
    defs[name]={properties:{left:{$ref:"#/$defs/"+previous},right:{$ref:"#/$defs/"+previous}}};
  }
  assert.throws(()=>new SchemaAdmission().admit({$defs:defs,$ref:"#/$defs/i"}),/complexity/);
});
