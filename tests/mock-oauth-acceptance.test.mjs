import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {MockOAuthAcceptance} from "./fixtures/mock-oauth-acceptance.mjs";
function fixture(overrides={}){
 const calls=[],marker=new Map();let now=1000;
 const io=async(kind,data)=>{
  calls.push([kind,data]);
  if(overrides[kind])return overrides[kind](data,calls);
  if(kind==="register")return {client_id:"synthetic-client"};
  if(kind==="exchange")return {access_token:"synthetic-access",refresh_token:"synthetic-refresh",token_type:"Bearer",expires_in:900};
  if(kind==="bearer")return data.authorization==="Bearer synthetic-access"&&!calls.some(([k])=>k==="revoke")?"verified":"rejected";
  if(kind==="revoke"||kind==="contain")return "acknowledged";
  if(kind==="refresh")return {error:"invalid_grant"};
  throw Error("unexpected mock call");
 };
 const model=new MockOAuthAcceptance({io,marker,lock:async work=>work(),clock:()=>now,deadline:1000000});
 return {model,calls,marker,advance:n=>now+=n};
}
async function issued(f){
 assert.equal(await f.model.register(true),"registered");
 const start=f.model.begin(true);
 assert.equal(start.code_challenge_method,"S256");
 assert.match(start.code_challenge,/^[A-Za-z0-9][A-Za-z0-9_-]{42}$/);
 assert.equal(await f.model.callback("code=synthetic-code&state="+start.state,true,()=>true),"issued");
 const request=f.calls.find(([k])=>k==="exchange")[1];
 assert.equal(createHash("sha256").update(request.code_verifier).digest("base64url"),start.code_challenge);
}
test("mock OAuth requires separate authorization and never auto-registers",async()=>{
 const f=fixture();assert.equal(await f.model.register(false),"blocked");assert.equal(f.calls.length,0);
 assert.equal(await f.model.register(true),"registered");assert.equal(f.model.begin(false),undefined);
 assert.equal(await f.model.register(true),"blocked");assert.equal(f.calls.length,1);
});
test("mock registration ambiguity consumes attempt and forbids retry",async()=>{
 const f=fixture({register:()=>{throw Error();}});
 assert.equal(await f.model.register(true),"registration-uncertain");assert.equal(f.marker.get("attempt"),true);
 assert.equal(await f.model.register(true),"blocked");assert.equal(f.calls.length,1);
});
test("mock registration blocks prior persistent attempt and unexpected secrets",async()=>{
 const f=fixture();f.marker.set("attempt",true);assert.equal(await f.model.register(true),"blocked");assert.equal(f.calls.length,0);
 const g=fixture({register:()=>({client_id:"synthetic-client",client_secret:"synthetic-secret"})});
 assert.equal(await g.model.register(true),"registration-uncertain");
});
test("mock callback consumes state on mismatch, duplicates, cleanup failure or expiry",async()=>{
 for(const mode of ["mismatch","duplicate","cleanup","expiry"]){
  const f=fixture();await f.model.register(true);const s=f.model.begin(true);
  if(mode==="expiry")f.advance(300001);
  const q="code=synthetic-code&state="+(mode==="mismatch"?"wrong":s.state)+(mode==="duplicate"?"&code=other":"");
  assert.equal(await f.model.callback(q,true,()=>mode!=="cleanup"),"callback-rejected");
  assert.equal(await f.model.callback(q,true,()=>true),"blocked");assert.equal(f.calls.length,1);
 }
});
test("mock baseline, explicit revocation and original credential replay",async()=>{
 const f=fixture();await issued(f);assert.equal(await f.model.baseline(),"baseline-passed");
 assert.equal(await f.model.revoke(false),"blocked");assert.equal(await f.model.revoke(true),"revocation-acknowledged");
 assert.equal(await f.model.replay(),"passed");
 const b=f.calls.filter(([k])=>k==="bearer").map(([,v])=>v);
 assert.deepEqual(b.map(v=>v.authorization),[undefined,"Bearer synthetic-invalid","Bearer synthetic-access","Bearer synthetic-access"]);
 assert.ok(b.every(v=>v.credentials==="omit"&&v.redirect==="error"));
 assert.equal(f.calls.find(([k])=>k==="revoke")[1].token,"synthetic-refresh");
 assert.equal(f.calls.find(([k])=>k==="refresh")[1].refresh_token,"synthetic-refresh");
 assert.equal(await f.model.replay(),"blocked");
});
test("mock negative controls cannot be substituted by generic failure",async()=>{
 const f=fixture({bearer:()=>"unavailable"});await issued(f);
 assert.equal(await f.model.baseline(),"containment-required");
 assert.equal(await f.model.revoke(true),"revocation-acknowledged");assert.equal(await f.model.replay(),"blocked");
});
test("mock revocation acknowledgment alone cannot pass; refresh success or errors require containment",async()=>{
 for(const refresh of [()=>({access_token:"synthetic-new"}),()=>({error:"server_error"}),()=>{throw Error();}]){
  const f=fixture({refresh});await issued(f);await f.model.baseline();await f.model.revoke(true);
  assert.equal(await f.model.replay(),"containment-required");
 }
});
test("mock replay after ordinary expiry cannot pass",async()=>{
 const f=fixture();await issued(f);await f.model.baseline();await f.model.revoke(true);f.advance(900001);
 assert.equal(await f.model.replay(),"blocked");
});

test("mock baseline blocks overlapping revocation",async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const f=fixture({bearer:async data=>{if(!data.authorization)await gate;return data.authorization==="Bearer synthetic-access"?"verified":"rejected";}});
 await issued(f);const baseline=f.model.baseline();
 assert.equal(await f.model.revoke(true),"blocked");release();assert.equal(await baseline,"baseline-passed");
 assert.equal(await f.model.revoke(true),"revocation-acknowledged");
});
test("mock baseline stops dispatch after deadline or expiry between awaits",async()=>{
 let f;f=fixture({bearer:()=>{f.advance(1000000);return "rejected";}});
 await issued(f);assert.equal(await f.model.baseline(),"containment-required");
 assert.equal(f.calls.filter(([k])=>k==="bearer").length,1);
});
test("mock issuance lifetime starts before exchange response",async()=>{
 let f;f=fixture({exchange:()=>{f.advance(2000);return {access_token:"synthetic-access",refresh_token:"synthetic-refresh",token_type:"Bearer",expires_in:1};}});
 await f.model.register(true);const s=f.model.begin(true);
 assert.equal(await f.model.callback("code=synthetic-code&state="+s.state,true,()=>true),"containment-required");
 assert.equal(await f.model.baseline(),"blocked");assert.equal(await f.model.contain(true),"containment-acknowledged");
});
test("mock malformed issuance retains known credentials for explicitly authorized containment",async()=>{
 const f=fixture({exchange:()=>({access_token:"synthetic-partial",token_type:7})});
 await f.model.register(true);const s=f.model.begin(true);
 assert.equal(await f.model.callback("code=synthetic-code&state="+s.state,true,()=>true),"issuance-uncertain");
 assert.equal(await f.model.contain(false),"blocked");assert.equal(await f.model.contain(true),"containment-acknowledged");
 assert.equal(f.calls.find(([k])=>k==="contain")[1].token,"synthetic-partial");assert.equal(await f.model.contain(true),"blocked");
});
test("mock unexpected refresh retains both original and newly issued credentials for containment",async()=>{
 const f=fixture({refresh:()=>({access_token:"synthetic-new-access",refresh_token:"synthetic-new-refresh"})});
 await issued(f);await f.model.baseline();await f.model.revoke(true);
 assert.equal(await f.model.replay(),"containment-required");assert.equal(await f.model.contain(true),"containment-acknowledged");
 assert.deepEqual(f.calls.filter(([k])=>k==="contain").map(([,v])=>v.token),["synthetic-refresh","synthetic-access","synthetic-new-refresh","synthetic-new-access"]);
});
test("mock replay stops refresh dispatch when original access expires during replay",async()=>{
 let f;f=fixture({bearer:(data,calls)=>{if(calls.some(([k])=>k==="revoke")){f.advance(900001);return "rejected";}return data.authorization==="Bearer synthetic-access"?"verified":"rejected";}});
 await issued(f);await f.model.baseline();await f.model.revoke(true);
 assert.equal(await f.model.replay(),"containment-required");assert.ok(!f.calls.some(([k])=>k==="refresh"));
});
