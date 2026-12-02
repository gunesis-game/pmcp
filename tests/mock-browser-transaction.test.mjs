import assert from "node:assert/strict";
import {test} from "node:test";
import {MockBrowserTransaction} from "./fixtures/mock-browser-transaction.mjs";
import {MockOAuthTransport} from "./fixtures/mock-oauth-transport.mjs";
const resource="https://pmcp.gunesis.net/mcp",state="a".repeat(64),verifier="b".repeat(64);
const storage=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};};
function fixture(){
 let now=1000,busy=false;
 const local=storage(),session=storage(),locks={request:async(k,o,fn)=>{if(busy)return fn(null);busy=true;try{return await fn({name:k});}finally{busy=false;}}};
 const make=()=>new MockBrowserTransaction({local,session,locks,clock:()=>now,deadline:500000});
 return {make,local,session,advance:n=>now+=n};
}
test("browser mock registration marker survives adapter replacement and excludes overlap",async()=>{
 const f=fixture();let release,calls=0;const gate=new Promise(r=>release=r);
 const first=f.make().register(true,async()=>{calls++;await gate;throw Error();});
 assert.equal(await f.make().register(true,()=>{calls++;}),"blocked");
 release();assert.equal(await first,"registration-uncertain");
 assert.equal(await f.make().register(true,()=>{calls++;}),"blocked");assert.equal(calls,1);
});
test("browser mock registration fails closed without exclusive lock",async()=>{
 const m=new MockBrowserTransaction({local:storage(),session:storage(),clock:()=>0,deadline:1000});
 assert.equal(await m.register(true,()=>assert.fail()),"blocked");
});
test("browser mock callback survives adapter replacement and consumes transaction once",()=>{
 const f=fixture();assert.equal(f.make().prepare({state,verifier,clientId:"synthetic-client"},true),true);
 assert.deepEqual(f.make().consume(resource+"?code=synthetic-code&state="+state,url=>url===resource,true),{clientId:"synthetic-client",verifier,code:"synthetic-code"});
 assert.equal(f.make().consume(resource+"?code=synthetic-code&state="+state,()=>true,true),undefined);
});
test("browser mock callback rejects wrong origin, duplicates, fragment, cleanup failure and expiry",()=>{
 for(const mode of ["origin","duplicate","fragment","cleanup","expiry"]){
  const f=fixture();f.make().prepare({state,verifier,clientId:"synthetic-client"},true);
  if(mode==="expiry")f.advance(300001);
  const url=(mode==="origin"?"https://example.invalid/mcp":resource)+"?code=synthetic-code&state="+state+(mode==="duplicate"?"&state="+state:mode==="fragment"?"#fragment":"");
  assert.equal(f.make().consume(url,()=>mode!=="cleanup",true),undefined);
  assert.equal(f.make().consume(resource+"?code=synthetic-code&state="+state,()=>true,true),undefined);
 }
});
test("browser mock streaming reader bounds bytes and rejects invalid UTF-8",async()=>{
 const stream=chunks=>new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close();}});
 const signal=new AbortController().signal;
 assert.equal(await MockBrowserTransaction.read(stream([new Uint8Array([0xc3]),new Uint8Array([0xa9])]),signal),"é");
 await assert.rejects(MockBrowserTransaction.read(stream([new Uint8Array(32768),new Uint8Array(1)]),signal));
 await assert.rejects(MockBrowserTransaction.read(stream([new Uint8Array([0xff])]),signal));
});
test("browser mock streaming cancellation does not await stalled source",async()=>{
 const c=new AbortController();const body=new ReadableStream({pull(){return new Promise(()=>{});},cancel(){return new Promise(()=>{});}});
 const pending=MockBrowserTransaction.read(body,c.signal);c.abort();
 await assert.rejects(pending);assert.equal(body.locked,false);
});
test("mock transport rejects duplicate and escaped duplicate JSON keys",async()=>{
 for(const body of ['{"client_id":"a","client_id":"b"}','{"client_id":"a","client_\\u0069d":"b"}','{"nested":{"a":1,"a":2}}']){
  const t=new MockOAuthTransport(async()=>({status:201,body,contentType:"application/json",redirected:false,cors:true}));
  await assert.rejects(t.request("register",{}),/inconclusive/);
 }
});
