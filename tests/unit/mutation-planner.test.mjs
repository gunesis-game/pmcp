import assert from "node:assert/strict";
import {test} from "node:test";
import {MutationPlanner} from "../../src/write/MutationPlanner.ts";

const pin=(kind,name,revision)=>({collection:"auth",kind,name,revision});
const old=pin("context","oauth","r1"),current=pin("context","oauth","r2"),a=pin("section","a","r1"),b=pin("section","b","r1");
const item=(reference,payload,contexts=[])=>({reference,payload,contexts,rules:[]});
const snapshot={name:"auth",revision:"c1",sections:[a,b],contexts:[current],rules:[]};
const values=[item(old,"old"),item(current,"new"),item(a,"A",[old]),item(b,"B",[old])];
const planner=(snap=snapshot)=>new MutationPlanner({
  snapshot:async()=>snap,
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

test("create plans forward definitions without storage and rejects unavailable external references",async()=>{
  const empty=new MutationPlanner({snapshot:async()=>undefined,lookup:async()=>undefined});
  const input="# Collection: auth\nContexts: oauth\n\n## Section: a\n\nA\n\n## Context: oauth\n\nBackground\n";
  const plan=await empty.plan({operation:"create",markdown:input});
  assert.equal(plan.additions.length,2);
  assert.deepEqual(plan.additions[1].contexts,[plan.additions[0].reference]);
  await assert.rejects(empty.plan({operation:"create",markdown:input.replace("Contexts: oauth","Contexts: private#context/oauth@r1")}),/unavailable/);
});

test("fork feedback identifies updated and retained sections from the final graph",async()=>{
 const result=await planner().plan({operation:"update",markdown:markdown("## Context: oauth@r2\n\nchanged\n\n## Section: a@r1\nContexts: oauth\n\nA")},true);
 const fork=result.forks[0];
 assert.deepEqual(fork.previous,current);
 assert.deepEqual(fork.current,result.additions[0].reference);
 assert.deepEqual(fork.updated,[result.additions[1].reference]);
 // b retains r1, not the immediately preceding head r2.
 assert.equal(fork.retainedCount,0);
 const snap={...snapshot,contexts:[old]};
 const retained=await planner(snap).plan({operation:"update",markdown:markdown("## Context: oauth@r1\n\nchanged\n\n## Section: a@r1\nContexts: oauth\n\nA")},true);
 assert.deepEqual(retained.forks[0].retained,[b]);
 assert.equal(retained.forks[0].retainedCount,1);
});

test("context fork suggests a pinned association-only rebind preserving other bindings",async()=>{
 const extra=pin("context","other","r1");
 const snap={...snapshot,contexts:[old,extra]};
 const records=[...values.filter(value=>value.reference.name!=="b"),item(b,"B",[old,extra]),item(extra,"Other")];
 const planner=new MutationPlanner({snapshot:async()=>snap,lookup:async r=>records.find(v=>v.reference.kind===r.kind&&v.reference.name===r.name&&v.reference.revision===r.revision)});
 const result=await planner.plan({operation:"update",markdown:markdown("## Context: oauth@r1\n\nchanged")},true);
 const fork=result.forks[0];
 const snippet=fork.suggestions.find(s=>s.includes("## Section: b@r1"));
 assert.ok(snippet);
 assert.ok(snippet.includes("Contexts: auth#context/oauth@"+fork.current.revision+", auth#context/other@r1"));
 assert.ok(snippet.includes("Rules: none\nKeep text: true"));
 assert.ok(!snippet.includes("\nB\n"));
 const hidden=await planner.plan({operation:"update",markdown:markdown("## Context: oauth@r1\n\nchanged")});
 assert.deepEqual(hidden.forks,[]);
});

test("independent new section validation failures are aggregated before dependency lookups",async()=>{
 let lookups=0;
 const planner=new MutationPlanner({snapshot:async()=>undefined,lookup:async()=>{lookups++;return undefined;}});
 const input="# Collection: auth\n\n## Section: a\n\nA\n\n## Section: b\n\nB\n";
 await assert.rejects(planner.plan({operation:"create",markdown:input}),error=>{
  assert.equal(error.code,"VALIDATION_FAILED");
  assert.match(error.problem,/Definition 1 \(section\): Section requires at least one context/);
  assert.match(error.problem,/Definition 2 \(section\): Section requires at least one context/);
  return true;
 });
 assert.equal(lookups,0);
 const many="# Collection: auth\n\n"+Array.from({length:20},(_,i)=>"## Section: s-"+i+"\n\nText.\n").join("\n");
 await assert.rejects(planner.plan({operation:"create",markdown:many}),error=>{
  assert.equal(error.code,"VALIDATION_FAILED");
  assert.match(error.problem,/More errors not shown/);
  assert.equal(error.problem.match(/Definition /g).length,16);
  return true;
 });
 assert.equal(lookups,0);
});

test("lexically independent definition failures are aggregated without storage access",async()=>{
 let calls=0;
 const planner=new MutationPlanner({snapshot:async()=>{calls++;return undefined;},lookup:async()=>{calls++;return undefined;}});
 const input="# Collection: auth\n\n## Section: a\nContexts: invalid_name\n\nA\n\n## Rule: b\n\nBad rule.\n";
 await assert.rejects(planner.plan({operation:"create",markdown:input}),error=>{
  assert.equal(error.code,"VALIDATION_FAILED");
  assert.match(error.problem,/Definition 1 \(section\): Invalid association list/);
  assert.match(error.problem,/Definition 2 \(rule\): Rule requires Schema/);
  return true;
 });
 assert.equal(calls,0);
 await assert.rejects(planner.plan({operation:"create",markdown:input+"\n# Collection: other\n"}),/Invalid knowledge Markdown/);
 assert.equal(calls,0);
});

test("semantic validation aggregates independent invalid removals",async()=>{
 await assert.rejects(planner().plan({operation:"update",collection:"auth@c1",remove:["auth#section/missing-a@r1","auth#section/missing-b@r1"]}),error=>{
  assert.equal(error.code,"VALIDATION_FAILED");
  assert.match(error.problem,/Removal 1: Invalid explicit removal/);
  assert.match(error.problem,/Removal 2: Invalid explicit removal/);
  return true;
 });
});
test("semantic definition failures aggregate within a stage and prevent dependent lookups",async()=>{
 const calls=[];
 const source=new MutationPlanner({snapshot:async()=>undefined,lookup:async r=>{
  calls.push(r);
  return values.find(v=>v.reference.kind===r.kind&&v.reference.name===r.name&&v.reference.revision===r.revision);
 }});
 const input="# Collection: fresh\n\n## Context: a\nRules: auth#rule/none@r1\n\nA\n\n## Context: b\nRules: auth#rule/none@r1\n\nB\n\n## Section: c\nContexts: a\n\nC\n";
 // Unavailable references are intentionally not converted into validation failures.
 await assert.rejects(source.plan({operation:"create",markdown:input}),error=>error.code==="NOT_FOUND");
 assert.equal(calls.length,1);
});

test("duplicate resolved context pins aggregate across independent sections",async()=>{
 const source=new MutationPlanner({snapshot:async()=>undefined,lookup:async r=>values.find(v=>v.reference.kind===r.kind&&v.reference.name===r.name&&v.reference.revision===r.revision)});
 const input="# Collection: auth\n\n## Section: a\nContexts: oauth@r1, auth#context/oauth@r1\n\nA\n\n## Section: b\nContexts: oauth@r1, auth#context/oauth@r1\n\nB\n";
 await assert.rejects(source.plan({operation:"create",markdown:input}),error=>{
  assert.equal(error.code,"VALIDATION_FAILED");
  assert.match(error.problem,/Definition 1 \(section\): Duplicate association/);
  assert.match(error.problem,/Definition 2 \(section\): Duplicate association/);
  return true;
 });
});

test("stale explicit removal reports conflict with current pin",async()=>{
 await assert.rejects(planner().plan({operation:"update",collection:"auth@c1",remove:["auth#section/a@wrong"]}),error=>error.code==="CONFLICT"&&error.problem.includes("auth#section/a@r1"));
});
