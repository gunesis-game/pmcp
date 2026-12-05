import assert from "node:assert/strict";
import {test} from "node:test";
import {SelectionRenderer} from "../../src/knowledge/SelectionRenderer.ts";
import {ReferenceFormat} from "../../src/knowledge/Reference.ts";
import {ItemReader} from "../../src/markdown/ItemReader.ts";

test("selection rendering preserves membership order, exact dependencies and known payload omission",()=>{
  const section={collection:"auth",kind:"section",name:"login",revision:"s1"};
  const context={collection:"auth",kind:"context",name:"oauth",revision:"c2"};
  const historical={...context,revision:"c1"};
  const external={collection:"shared",kind:"context",name:"policy",revision:"p1"};
  const format=ReferenceFormat.format;
  const snapshot={name:"auth",revision:"r1",sections:[section],contexts:[context],rules:[]};
  const items=new Map([external,historical,context,section].map(reference=>[format(reference),{
    reference,payload:"Payload "+reference.revision,contexts:reference===section?[historical,external]:[],rules:[]
  }]));
  const output=new SelectionRenderer().renderSelection(snapshot,[section],items,false,new Set([format(context)]));
  const parsed=new ItemReader().read(output);
  assert.equal(parsed.collection,"auth@r1");
  assert.equal(parsed.metadata.selection,"section/login");
  assert.deepEqual(parsed.items.map(item=>item.reference),["login@s1","oauth@c2",format(external),format(historical)]);
  assert.deepEqual(parsed.items.map(item=>item.dependency),[false,false,true,true]);
  assert.equal(parsed.items[0].metadata.contexts,"oauth@c1, shared#context/policy@p1");
  assert.equal(parsed.items[1].metadata["already held"],"true");
  assert.equal(parsed.items[1].payload,undefined);
  assert.equal(parsed.items[3].payload,"Payload c1");
});
