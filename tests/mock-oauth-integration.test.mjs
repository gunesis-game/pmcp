import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {MockBrowserTransaction} from "./fixtures/mock-browser-transaction.mjs";
import {MockOAuthAcceptance} from "./fixtures/mock-oauth-acceptance.mjs";
import {MockOAuthTransport} from "./fixtures/mock-oauth-transport.mjs";

const resource="https://pmcp.gunesis.net/mcp";
function storage(){
 const map=new Map();
 return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
function fixture(mode="success"){
 const local=storage(),session=storage(),calls=[];
 let now=1000,busy=false,revoked=false,challenge;
 const clock=()=>now,deadline=500000;
 const locks={request:async(k,o,fn)=>{if(busy)return fn(null);busy=true;try{return await fn({name:k});}finally{busy=false;}}};
 const makeBrowser=()=>new MockBrowserTransaction({local,session,locks,clock,deadline});
 let browser=makeBrowser();
 const adapter={register:(...a)=>browser.register(...a),prepare:(...a)=>browser.prepare(...a),consume:(...a)=>browser.consume(...a)};
 const transport=new MockOAuthTransport(async(kind,data,signal)=>{
  calls.push([kind,data]);
  const envelope=(status,body,extra={})=>({status,body,contentType:"application/json",redirected:false,cors:true,...extra});
  const streamed=async(status,value)=>{
   const bytes=new TextEncoder().encode(JSON.stringify(value));
   const stream=new ReadableStream({start(c){c.enqueue(bytes.subarray(0,7));c.enqueue(bytes.subarray(7));c.close();}});
   return envelope(status,await MockBrowserTransaction.read(stream,signal));
  };
  if(kind==="register")return streamed(201,{client_id:"synthetic-client"});
  if(kind==="exchange"){
   assert.equal(session.map.size,0);
   assert.equal(data.redirect_uri,resource);assert.equal(data.resource,resource);
   assert.equal(createHash("sha256").update(data.code_verifier).digest("base64url"),challenge);
   if(mode==="lost")throw Error("synthetic-response-lost");
   return streamed(200,{access_token:"synthetic-original-access",refresh_token:"synthetic-original-refresh",token_type:"Bearer",expires_in:900});
  }
  if(kind==="bearer"){
   assert.equal(data.credentials,"omit");assert.equal(data.redirect,"error");
   if(data.authorization==="Bearer synthetic-original-access"&&!revoked)return envelope(200,"AUTH_VERIFIED",{assertionVerified:true});
   if(revoked&&mode==="generic-rejection")return envelope(503,"INVALID_TOKEN",{bearerRejection:true});
   return envelope(401,"INVALID_TOKEN",{bearerRejection:true});
  }
  if(kind==="revoke"){assert.equal(data.token,"synthetic-original-refresh");revoked=true;return envelope(200,"");}
  if(kind==="refresh"){assert.equal(data.refresh_token,"synthetic-original-refresh");return mode==="unexpected-refresh"?streamed(200,{access_token:"synthetic-new-access",refresh_token:"synthetic-new-refresh"}):streamed(400,{error:"invalid_grant"});}
  if(kind==="contain")return envelope(200,"");
  throw Error("unexpected mock operation");
 });
 const make=()=>new MockOAuthAcceptance({io:(k,d)=>transport.request(k,d),browser:adapter,clock,deadline});
 return {make,local,session,calls,advance:n=>now+=n,navigate:()=>{browser=makeBrowser();},challenge:c=>challenge=c};
}
async function issue(f,mode="success"){
 let m=f.make();assert.equal(await m.register(true),"registered");
 const s=m.begin(true);f.challenge(s.code_challenge);m=undefined;f.navigate();m=f.make();
 const url=resource+"?code=synthetic-code&state="+s.state;
 const result=await m.callback(url,true,u=>u===resource&&mode!=="cleanup");
 assert.equal(f.session.map.size,0);
 return {m,result,url};
}
test("integrated mock browser registration, streamed issuance and original replay",async()=>{
 const f=fixture();const {m,result,url}=await issue(f);assert.equal(result,"issued");
 assert.equal(await m.callback(url,true,()=>true),"blocked");
 assert.equal(await f.make().register(true),"blocked");
 assert.equal(await m.baseline(),"baseline-passed");assert.equal(await m.revoke(true),"revocation-acknowledged");assert.equal(await m.replay(),"passed");
 assert.deepEqual(f.calls.map(([k])=>k),["register","exchange","bearer","bearer","bearer","revoke","bearer","refresh"]);
 assert.deepEqual([...f.local.map.values()],["attempted"]);assert.equal(f.session.map.size,0);
});
test("integrated mock cleanup failure never dispatches exchange",async()=>{
 const f=fixture();const {m,result}=await issue(f,"cleanup");assert.equal(result,"callback-rejected");
 assert.equal(await m.baseline(),"blocked");assert.deepEqual(f.calls.map(([k])=>k),["register"]);
});
test("integrated mock lost issuance remains unresolved",async()=>{
 const f=fixture("lost");const {m,result}=await issue(f);assert.equal(result,"issuance-uncertain");
 assert.equal(m.unknownGrant,true);assert.equal(await m.contain(true),"containment-unresolved");
 assert.deepEqual(f.calls.map(([k])=>k),["register","exchange"]);
});
test("integrated mock generic post-revocation failure cannot pass",async()=>{
 const f=fixture("generic-rejection");const {m,result}=await issue(f);assert.equal(result,"issued");
 await m.baseline();await m.revoke(true);assert.equal(await m.replay(),"containment-required");
 assert.equal(m.stage,"replay-attempted");
});
test("integrated mock unexpected refresh captures new credentials without persistence",async()=>{
 const f=fixture("unexpected-refresh");const {m,result}=await issue(f);assert.equal(result,"issued");
 await m.baseline();await m.revoke(true);assert.equal(await m.replay(),"containment-required");
 assert.equal(await m.contain(true),"containment-acknowledged");
 assert.deepEqual(f.calls.filter(([k])=>k==="contain").map(([,v])=>v.token),["synthetic-original-refresh","synthetic-original-access","synthetic-new-refresh","synthetic-new-access"]);
 assert.deepEqual([...f.local.map.values()],["attempted"]);assert.equal(f.session.map.size,0);
});

test("fresh callback cannot exchange without transaction or repeat consumed callback",async()=>{
 const f=fixture();assert.equal(await f.make().callback(resource+"?code=synthetic-code&state="+"a".repeat(64),true,()=>true),"callback-rejected");
 assert.equal(f.calls.length,0);
 const {result,url}=await issue(f);assert.equal(result,"issued");
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(f.calls.filter(([k])=>k==="exchange").length,1);
});
test("fresh callback rejects tampered verifier or expired transaction",async()=>{
 for(const mode of ["verifier","expiry","marker"]){
  const f=fixture();let m=f.make();await m.register(true);const s=m.begin(true);f.challenge(s.code_challenge);
  if(mode==="verifier"){const [key,raw]=[...f.session.map][0];const data=JSON.parse(raw);data.verifier=data.verifier==="a".repeat(64)?"b".repeat(64):"a".repeat(64);f.session.setItem(key,JSON.stringify(data));}
  if(mode==="expiry")f.advance(300001);
  if(mode==="marker")f.local.map.clear();
  m=undefined;f.navigate();
  assert.equal(await f.make().callback(resource+"?code=synthetic-code&state="+s.state,true,()=>true),"callback-rejected");
  assert.equal(f.session.map.size,0);assert.deepEqual(f.calls.map(([k])=>k),["register"]);
 }
});
test("fresh callback after issuance never reconstructs original credentials",async()=>{
 const f=fixture();const {result}=await issue(f);assert.equal(result,"issued");
 f.navigate();const m=f.make();assert.equal(await m.baseline(),"blocked");assert.equal(await m.revoke(true),"blocked");assert.equal(await m.replay(),"blocked");
 assert.deepEqual([...f.local.map.values()],["attempted"]);assert.equal(f.session.map.size,0);
});
