import assert from "node:assert/strict";
import {test} from "node:test";
import {ReferenceFormat} from "../../src/knowledge/Reference.ts";
import {ReferenceResolver} from "../../src/knowledge/ReferenceResolver.ts";

const pin=(collection,name,revision,kind="context")=>({collection,kind,name,revision});
const old=pin("auth","oauth","r1"),current=pin("auth","oauth","r2"),external=pin("other","oauth","r1");
function fixture(){
  const calls=[];
  const resolver=new ReferenceResolver({
    lookup:async ref=>{
      calls.push(ref);
      const found=[old,current,external].find(p=>p.collection===ref.collection&&p.kind===ref.kind&&p.name===ref.name&&p.revision===(ref.revision??"r2"));
      return found?{reference:found,payload:"text",contexts:[],rules:[]}:undefined;
    }
  });
  return {resolver,calls};
}

test("exact public pins never fall back to current",async()=>{
  const {resolver,calls}=fixture();
  assert.deepEqual((await resolver.resolve(resolver.parse("oauth@r1","auth","context"))).reference,old);
  assert.deepEqual((await resolver.resolve(resolver.parse("oauth","auth","context"))).reference,current);
  assert.deepEqual((await resolver.resolve(resolver.parse("other#context/oauth@r1","auth","context"))).reference,external);
  await assert.rejects(resolver.resolve(resolver.parse("oauth@missing","auth","context")),/unavailable/);
  assert.throws(()=>resolver.parse("other#context/oauth","auth","context"));
  assert.throws(()=>resolver.parse("other#rule/oauth@r1","auth","context"));
});

test("omission preserves pins; explicit unpinned drift conflicts; exact rebind is allowed",async()=>{
  const {resolver}=fixture();
  const base={collection:"auth",kind:"context",previous:[old]};
  assert.deepEqual(await resolver.associations({...base,defaults:"oauth@r2"}),[old]);
  await assert.rejects(resolver.associations({...base,explicit:"oauth"}),/CONFLICT.*r1.*r2/);
  assert.deepEqual(await resolver.associations({...base,explicit:"oauth@r2"}),[current]);
  await assert.rejects(resolver.associations({...base,explicit:"oauth@r1,auth#context/oauth@r1"}),/Duplicate/);
  assert.deepEqual(await resolver.associations({collection:"auth",kind:"rule",explicit:"none"}),[]);
  await assert.rejects(resolver.associations({collection:"auth",kind:"context"}),/at least one/);
});

test("submitted forward definitions win; stale unchanged copies cannot establish new historical bindings",async()=>{
  const {resolver}=fixture();
  const planned=pin("auth","oauth","r3");
  const key="auth#context/oauth";
  const base={collection:"auth",kind:"context",explicit:"oauth"};
  assert.deepEqual(await resolver.associations({...base,previous:[old],submitted:new Map([[key,{reference:planned}]])}),[planned]);
  const submitted=new Map([[key,{reference:old,unchangedStale:true}]]);
  assert.deepEqual(await resolver.associations({...base,previous:[old],submitted}),[old]);
  await assert.rejects(resolver.associations({...base,submitted}),/CONFLICT/);
  await assert.rejects(resolver.associations({...base,previous:[current],submitted}),/CONFLICT/);
  assert.deepEqual(await resolver.associations({...base,explicit:"oauth@r1",submitted}),[old]);
});

test("association conflict alternatives preserve every other submitted entry",async()=>{
 const {resolver}=fixture();
 const config={collection:"auth",kind:"context",previous:[old,external],explicit:"other#context/oauth@r1, oauth, future",submitted:new Map([["auth#context/future",{reference:pin("auth","future","unpublished")} ]])};
 await assert.rejects(resolver.associations(config),error=>{
  assert.equal(error.code,"CONFLICT");
  assert.ok(error.problem.includes("Retain: Contexts: other#context/oauth@r1, auth#context/oauth@r1, future"));
  assert.ok(error.problem.includes("Adopt: Contexts: other#context/oauth@r1, auth#context/oauth@r2, future"));
  assert.ok(!error.problem.includes("unpublished"));
  return true;
 });
});

test("canonical qualified references round trip across all item kinds",()=>{
  for(const kind of ["section","context","rule"]){
    for(const revision of [undefined,"r_1-2"]){
      const reference={collection:"auth-guide",kind,name:"oauth-2",...(revision?{revision}:{})};
      assert.deepEqual(ReferenceFormat.parseQualified(ReferenceFormat.format(reference)),reference);
    }
  }
});

test("canonical qualified parser rejects malformed identities",()=>{
  for(const value of ["Auth#context/oauth","auth#unknown/oauth","auth#context/oauth@","auth#context/oauth@r.1","auth#context/-oauth","auth--guide#context/oauth","oauth","auth#context/oauth/extra"]){
    assert.equal(ReferenceFormat.parseQualified(value),undefined,value);
  }
});
