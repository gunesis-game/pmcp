import assert from "node:assert/strict";
import {test} from "node:test";
import {ValidationProblems} from "../../src/knowledge/ValidationProblems.ts";

test("validation diagnostics preserve order and indicate omitted errors",()=>{
  const problems=new ValidationProblems();
  assert.doesNotThrow(()=>problems.throwIfAny());
  for(let i=1;i<=16;i++)problems.add("diagnostic "+i);
  const expected=Array.from({length:16},(_,i)=>"diagnostic "+(i+1)).join("\nProblem: ");
  assert.throws(()=>problems.throwIfAny(),{code:"VALIDATION_FAILED",problem:expected});
  problems.add("hidden diagnostic");
  assert.throws(()=>problems.throwIfAny(),{code:"VALIDATION_FAILED",problem:expected+"\nMore errors not shown."});
});
