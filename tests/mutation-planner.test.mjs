import assert from "node:assert/strict";
import {test} from "node:test";
import {MutationPlanner} from "../src/write/MutationPlanner.ts";

const pin=(kind,name,revision)=>({collection:"auth",kind,name,revision});
const old=pin("context","oauth","r1"),current=pin("context","oauth","r2"),a=pin("section","a","r1"),b=pin("section","b","r1");
const item=(reference,payload,contexts=[])=>({reference,payload,contexts,rules:[]});
const snapshot={name:"auth",revision:"c1",sections:[a,b],contexts:[current],rules:[]};
const values=[item(old,"old"),item(current,"new"),item(a,"A",[old]),item(b,"B",[old])];
const planner=(snap=snapshot,read=true)=>new MutationPlanner({
  allowsWrite:async()=>true,allowsRead:async()=>read,snapshot:async()=>snap,
  lookup:async r=>values.find(v=>v.reference.collection===r.collection&&v.reference.kind===r.kind&&v.reference.name===r.name&&v.reference.revision===(r.revision??"r2"))
});
const markdown=(body)=>"# Collection: auth@c1\n\n"+body+"\n";

test("unchanged stale read produces no mutation and preserves current heads",async()=>{
  const plan=await planner().plan({operation:"update",markdown:markdown("## Context: oauth@r1\n\nold\n\n## Section: a@r1\nContexts: oauth\n\nA")});
  assert.equal(plan.unchanged,true);
  assert.deepEqual(plan.snapshot,snapshot);
  assert.deepEqual(plan.additions,[]);
});

test("copy-on-write edits context and only explicit section rebinds",async()=>{
  const plan=await planner().plan({operation:"update",markdown:markdown("## Context: oauth@r2\n\nchanged\n\n## Section: a@r1\nContexts: oauth\n\nA")});
  assert.equal(plan.additions.length,2);
  assert.equal(plan.additions[1].contexts[0].revision,plan.additions[0].reference.revision);
  assert.deepEqual(plan.snapshot.sections[1],b);
  assert.notEqual(plan.snapshot.revision,"c1");
});

test("omitted associations preserve exact pins and stale edits conflict",async()=>{
  const plan=await planner().plan({operation:"update",markdown:markdown("## Section: a@r1\n\nEdited")});
  assert.deepEqual(plan.additions[0].contexts,[old]);
  await assert.rejects(planner().plan({operation:"update",markdown:markdown("## Context: oauth@r1\n\nchanged")}),/CONFLICT/);
  await assert.rejects(planner().plan({operation:"update",markdown:markdown("## Section: a@r1\nContexts: oauth\n\nA")}),/CONFLICT/);
});

test("replacement requires exact explicit omissions; removal preserves surviving order",async()=>{
  const input="# Collection: auth@c1\nSelection: all\n\n## Section: b@r1\n\nB\n";
  await assert.rejects(planner().plan({operation:"replace",markdown:input}),/explicit removal/);
  const plan=await planner().plan({operation:"replace",markdown:input,remove:["auth#section/a@r1"]});
  assert.deepEqual(plan.snapshot.sections,[b]);assert.deepEqual(plan.removed,[a]);
  assert.equal(plan.additions.length,0);
  const removal=await planner().plan({operation:"update",collection:"auth@c1",remove:["auth#section/a@r1"]});
  assert.deepEqual(removal.snapshot.sections,[b]);
});

test("create plans forward definitions without storage and rejects unauthorized external references",async()=>{
  const empty=new MutationPlanner({allowsWrite:async()=>true,allowsRead:async()=>false,snapshot:async()=>undefined,lookup:async()=>{throw new Error("must not lookup");}});
  const input="# Collection: auth\nContexts: oauth\n\n## Section: a\n\nA\n\n## Context: oauth\n\nBackground\n";
  const plan=await empty.plan({operation:"create",markdown:input});
  assert.equal(plan.additions.length,2);
  assert.deepEqual(plan.additions[1].contexts,[plan.additions[0].reference]);
  await assert.rejects(empty.plan({operation:"create",markdown:input.replace("Contexts: oauth","Contexts: private#context/oauth@r1")}),/unavailable/);
});
