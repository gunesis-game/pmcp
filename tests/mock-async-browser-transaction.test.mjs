import test from "node:test";
import assert from "node:assert/strict";
import {MockAsyncBrowserTransaction} from "./fixtures/mock-async-browser-transaction.mjs";
import {preparePkce} from "./fixtures/mock-web-crypto-pkce.mjs";
const resource="https://pmcp.gunesis.net/mcp",key="pmcp.phase85.transaction",marker="pmcp.phase85.attempt";
function storage(){const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
function fixture(){
 let now=1000;
 const local=storage(),session=storage();local.setItem(marker,"attempted");
 const make=cryptoApi=>new MockAsyncBrowserTransaction({local,session,clock:()=>now,deadline:500000,cryptoApi});
 return {local,session,make,advance:n=>now+=n};
}
function deferredCrypto(){
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const api={subtle:{async digest(...args){entered();await gate;return crypto.subtle.digest(...args);}}};
 return {api,release,started};
}
async function prepared(f){
 const p=await preparePkce();
 assert.equal(await f.make().prepare({...p,clientId:"synthetic-client"},true),true);
 return {p,url:resource+"?code=synthetic-code&state="+p.state};
}
test("async callback clears storage and URL before awaited digest; overlapping callback cannot replay",async()=>{
 const f=fixture(),{p,url}=await prepared(f),d=deferredCrypto();let cleaned=0;
 const first=f.make(d.api).consume(url,u=>{assert.equal(u,resource);assert.equal(f.session.getItem(key),null);cleaned++;return true;},true);
 await d.started;
 assert.equal(cleaned,1);
 assert.equal(await f.make().consume(url,()=>true,true),undefined);
 d.release();
 assert.deepEqual(await first,{clientId:"synthetic-client",verifier:p.verifier,code:"synthetic-code",until:301000});
 assert.equal(f.session.getItem(key),null);
});
test("async callback rechecks expiry, registration marker and conflicting storage after digest",async()=>{
 for(const mode of ["expiry","marker","conflict"]){
  const f=fixture(),{url}=await prepared(f),d=deferredCrypto();
  const pending=f.make(d.api).consume(url,()=>true,true);
  await d.started;
  if(mode==="expiry")f.advance(300000);
  if(mode==="marker")f.local.removeItem(marker);
  if(mode==="conflict")f.session.setItem(key,"conflicting");
  d.release();
  assert.equal(await pending,undefined);
  assert.equal(f.session.getItem(key),mode==="conflict"?"conflicting":null);
 }
});
test("async prepare rechecks deadline and excludes concurrent writes",async()=>{
 const f=fixture(),p=await preparePkce(),d=deferredCrypto(),data={...p,clientId:"synthetic-client"};
 const pending=f.make(d.api).prepare(data,true);await d.started;
 f.advance(300000);d.release();
 assert.equal(await pending,false);assert.equal(f.session.getItem(key),null);
 const g=fixture(),a=deferredCrypto(),b=deferredCrypto();
 const first=g.make(a.api).prepare(data,true),second=g.make(b.api).prepare(data,true);
 await Promise.all([a.started,b.started]);a.release();assert.equal(await first,true);
 const raw=g.session.getItem(key);b.release();assert.equal(await second,false);assert.equal(g.session.getItem(key),raw);
});
test("async callback fails closed on crypto, cleanup, storage and malformed transaction failures",async()=>{
 for(const mode of ["crypto","cleanup","storage","duplicate","tamper","callback"]){
  const f=fixture(),{url}=await prepared(f);let cleaned=0,calls=0;
  const api={subtle:{async digest(...args){calls++;if(mode==="crypto")throw Error("synthetic failure");return crypto.subtle.digest(...args);}}};
  if(mode==="storage")f.session.removeItem=()=>{throw Error("synthetic storage failure");};
  if(mode==="duplicate")f.session.setItem(key,f.session.getItem(key).replace(/^\{/,'{"state":"duplicate",'));
  if(mode==="tamper"){const data=JSON.parse(f.session.getItem(key));data.verifier=data.verifier==="a".repeat(64)?"b".repeat(64):"a".repeat(64);f.session.setItem(key,JSON.stringify(data));}
  assert.equal(await f.make(api).consume(mode==="callback"?url+"&code=duplicate":url,()=>{cleaned++;return mode!=="cleanup";},true),undefined);
  assert.equal(cleaned,1);
  assert.equal(calls,["crypto","tamper"].includes(mode)?1:0);
  if(mode!=="storage")assert.equal(f.session.getItem(key),null);
 }
});
test("async prepare fails closed on unavailable crypto and absent marker",async()=>{
 const f=fixture(),p=await preparePkce(),data={...p,clientId:"synthetic-client"};
 assert.equal(await f.make({}).prepare(data,true),false);
 f.local.removeItem(marker);
 assert.equal(await f.make().prepare(data,true),false);
 assert.equal(f.session.getItem(key),null);
});
