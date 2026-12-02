import test from "node:test";
import assert from "node:assert/strict";
import {MockOAuthAcceptance} from "./fixtures/mock-oauth-acceptance.mjs";
import {MockBrowserTransaction} from "./fixtures/mock-browser-transaction.mjs";
import {MockAsyncBrowserTransaction} from "./fixtures/mock-async-browser-transaction.mjs";
import {MockOAuthTransport} from "./fixtures/mock-oauth-transport.mjs";
import {s256} from "./fixtures/mock-web-crypto-pkce.mjs";
const resource="https://pmcp.gunesis.net/mcp";
function storage(){const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
function fixture(){
 let now=1000,revoked=false,expectedChallenge;
 const local=storage(),session=storage(),calls=[];
 const clock=()=>now,deadline=500000,locks={request:async(k,o,fn)=>fn({name:k})};
 const transport=new MockOAuthTransport(async(kind,data)=>{
  calls.push(kind);
  const envelope=(status,body,extra={})=>({status,body,contentType:"application/json",redirected:false,cors:true,...extra});
  if(kind==="register")return envelope(201,JSON.stringify({client_id:"synthetic-client"}));
  if(kind==="exchange"){
   assert.equal(session.map.size,0);
   assert.equal(await s256(data.code_verifier),expectedChallenge);
   return envelope(200,JSON.stringify({access_token:"synthetic-original-access",refresh_token:"synthetic-original-refresh",token_type:"Bearer",expires_in:900}));
  }
  if(kind==="bearer"){
   assert.equal(data.credentials,"omit");assert.equal(data.redirect,"error");
   return !revoked&&data.authorization==="Bearer synthetic-original-access"?envelope(200,"AUTH_VERIFIED",{assertionVerified:true}):envelope(401,"INVALID_TOKEN",{bearerRejection:true});
  }
  if(kind==="revoke"){assert.equal(data.token,"synthetic-original-refresh");revoked=true;return envelope(200,"");}
  if(kind==="refresh"){assert.equal(data.refresh_token,"synthetic-original-refresh");return envelope(400,JSON.stringify({error:"invalid_grant"}));}
  throw Error("unexpected");
 });
 const make=(cryptoApi,cryptoTimeout=3000)=>{
  const registration=new MockBrowserTransaction({local,session,locks,clock,deadline});
  const asyncAdapter=new MockAsyncBrowserTransaction({local,session,clock,deadline,cryptoApi});
  const browser={register:(...a)=>registration.register(...a),prepare:(...a)=>asyncAdapter.prepare(...a),consume:(...a)=>asyncAdapter.consume(...a),commit:(...a)=>asyncAdapter.commit(...a)};
  return new MockOAuthAcceptance({browser,asyncBrowser:true,clock,deadline,cryptoTimeout,io:(k,d)=>transport.request(k,d)});
 };
 return {make,local,session,calls,advance:n=>now+=n,challenge:c=>expectedChallenge=c};
}
function deferred(){
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const api={subtle:{async digest(...a){entered();await gate;return crypto.subtle.digest(...a);}}};
 return {api,release,started};
}
async function begin(f,m=f.make()){
 assert.equal(await m.register(true),"registered");
 const p=await m.beginAsync(true);assert.ok(p);f.challenge(p.code_challenge);
 return {m,url:resource+"?code=synthetic-code&state="+p.state};
}
test("async mock fresh callback exchanges once and retains exact original credential sequence",async()=>{
 const f=fixture(),{url}=await begin(f),m=f.make();
 assert.equal(await m.callback(url,true,u=>u===resource),"issued");
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(await m.baseline(),"baseline-passed");
 assert.equal(await m.revoke(true),"revocation-acknowledged");assert.equal(await m.replay(),"passed");
 assert.deepEqual(f.calls,["register","exchange","bearer","bearer","bearer","revoke","bearer","refresh"]);
 assert.deepEqual([...f.local.map.values()],["consumed"]);assert.equal(f.session.map.size,0);
});
test("async preparation owns stage and cancellation excludes late storage writes",async()=>{
 const f=fixture(),d=deferred(),m=f.make(d.api),c=new AbortController();
 assert.equal(await m.register(true),"registered");
 const pending=m.beginAsync(true,c.signal);await d.started;
 assert.equal(m.stage,"preparation-running");
 assert.equal(await m.beginAsync(true),undefined);
 assert.equal(await m.callback(resource,true,()=>true),"blocked");
 c.abort();assert.equal(await pending,undefined);
 assert.equal(m.stage,"transaction-failed");d.release();
 await new Promise(r=>setImmediate(r));assert.equal(f.session.map.size,0);
 assert.deepEqual(f.calls,["register"]);
});
test("async callback cancellation, timeout and expiry exclude exchange after digest",async()=>{
 for(const mode of ["cancel","timeout","expiry"]){
  const f=fixture(),{url}=await begin(f),d=deferred(),m=f.make(d.api,mode==="timeout"?20:3000),c=new AbortController();
  let cleaned=0;
  const pending=m.callback(url,true,()=>{cleaned++;return true;},c.signal);
  await d.started;assert.equal(cleaned,1);assert.equal(f.session.map.size,0);
  assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
  if(mode==="cancel")c.abort();
  if(mode==="expiry"){f.advance(300000);d.release();}
  assert.equal(await pending,"callback-rejected");d.release();
  assert.equal(m.unknownGrant,false);assert.deepEqual(f.calls,["register"]);
 }
});
test("async same-instance callback uses conservative preparation deadline",async()=>{
 const f=fixture(),{m,url}=await begin(f);f.advance(300000);
 assert.equal(await m.callback(url,true,()=>true),"callback-rejected");
 assert.equal(m.unknownGrant,false);assert.deepEqual(f.calls,["register"]);
});

test("cancelled staged preparation is not eligible for fresh callback",async()=>{
 const f=fixture(),m=f.make(),c=new AbortController();
 assert.equal(await m.register(true),"registered");
 const original=f.session.setItem;
 let staged;
 f.session.setItem=(k,v)=>{original(k,v);staged=JSON.parse(v);c.abort();};
 assert.equal(await m.beginAsync(true,c.signal),undefined);
 assert.equal(staged.ready,false);
 const url=resource+"?code=synthetic-code&state="+staged.state;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.deepEqual(f.calls,["register"]);
});
test("failed physical removal spends marker and prevents later callback exchange",async()=>{
 const f=fixture(),{url}=await begin(f);
 const remove=f.session.removeItem;
 f.session.removeItem=()=>{throw Error("synthetic storage failure");};
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(f.session.map.size,1);
 assert.deepEqual([...f.local.map.values()],["consumed"]);
 f.session.removeItem=remove;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(f.session.map.size,0);
 assert.deepEqual(f.calls,["register"]);
});
