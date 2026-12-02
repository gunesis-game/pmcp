import assert from "node:assert/strict";
import {test} from "node:test";
import {MockOAuthTransport} from "./fixtures/mock-oauth-transport.mjs";
import {MockOAuthAcceptance} from "./fixtures/mock-oauth-acceptance.mjs";
const envelope=(status,body,extra={})=>({status,body,contentType:"application/json",redirected:false,cors:true,...extra});
test("mock transport rejects oversized, nonobject, malformed and wrong-media JSON",async()=>{
 for(const r of [envelope(201," ".repeat(32769)),envelope(201,"[]"),envelope(201,"{"),envelope(201,'{"client_id":"synthetic"}',{contentType:"text/html"})]){
  const t=new MockOAuthTransport(async()=>r);
  await assert.rejects(t.request("register",{}),/inconclusive/);
 }
});
test("mock transport requires explicit authenticated or rejected bearer evidence",async()=>{
 for(const [r,want] of [[envelope(200,"AUTH_VERIFIED",{assertionVerified:true}),"verified"],[envelope(200,"AUTH_VERIFIED"),"unavailable"],[envelope(401,"INVALID_TOKEN",{bearerRejection:true}),"rejected"],[envelope(401,"INVALID_TOKEN"),"unavailable"],[envelope(503,"INVALID_TOKEN",{bearerRejection:true}),"unavailable"]]){
  assert.equal(await new MockOAuthTransport(async()=>r).request("bearer",{}),want);
 }
});
test("mock transport excludes redirects, CORS failure and generic refresh errors",async()=>{
 for(const r of [envelope(400,'{"error":"invalid_grant"}',{redirected:true}),envelope(400,'{"error":"invalid_grant"}',{cors:false}),envelope(503,'{"error":"invalid_grant"}'),envelope(400,'{"error":"invalid_grant","access_token":null}')]){
  await assert.rejects(new MockOAuthTransport(async()=>r).request("refresh",{}),/inconclusive/);
 }
 assert.deepEqual(await new MockOAuthTransport(async()=>envelope(400,'{"error":"invalid_grant"}')).request("refresh",{}),{error:"invalid_grant"});
});
test("mock transport aborts timed out dispatch and never accepts its late response",async()=>{
 let release,signal;
 const t=new MockOAuthTransport((k,d,s)=>{signal=s;return new Promise(resolve=>release=resolve);},5);
 await assert.rejects(t.request("exchange",{}),/inconclusive/);
 assert.equal(signal.aborted,true);release(envelope(200,'{"access_token":"synthetic-late"}'));
});
test("lost mock issuance remains unknown even with explicit containment",async()=>{
 const calls=[];
 const transport=new MockOAuthTransport(async(kind)=>{
  calls.push(kind);
  if(kind==="register")return envelope(201,'{"client_id":"synthetic-client"}');
  if(kind==="exchange")return new Promise(()=>{});
  throw Error();
 },5);
 const m=new MockOAuthAcceptance({io:(k,d)=>transport.request(k,d),marker:new Map(),lock:async f=>f(),clock:()=>1000,deadline:100000});
 assert.equal(await m.register(true),"registered");const s=m.begin(true);
 assert.equal(await m.callback("code=synthetic-code&state="+s.state,true,()=>true),"issuance-uncertain");
 assert.equal(m.unknownGrant,true);assert.equal(await m.contain(true),"containment-unresolved");
 assert.deepEqual(calls,["register","exchange"]);
});
test("mock partial issuance cannot clear unknown grant through known credential acknowledgment",async()=>{
 const calls=[];
 const m=new MockOAuthAcceptance({io:async(k,d)=>{calls.push(k);if(k==="register")return {client_id:"synthetic-client"};if(k==="exchange")return {access_token:"synthetic-partial"};return "acknowledged";},marker:new Map(),lock:async f=>f(),clock:()=>1000,deadline:100000});
 await m.register(true);const s=m.begin(true);await m.callback("code=synthetic-code&state="+s.state,true,()=>true);
 assert.equal(await m.contain(true),"containment-unresolved");assert.equal(m.unknownGrant,true);assert.deepEqual(calls,["register","exchange","contain"]);
});
