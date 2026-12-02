import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {s256,preparePkce} from "./fixtures/mock-web-crypto-pkce.mjs";
import {MockBrowserTransaction} from "./fixtures/mock-browser-transaction.mjs";

test("native Web Crypto S256 matches RFC 7636 example and independent Node digest",async()=>{
 const verifier="dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
 assert.equal(await s256(verifier),"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
 const p=await preparePkce();
 assert.match(p.verifier,/^[a-f0-9]{64}$/);
 assert.match(p.state,/^[a-f0-9]{64}$/);
 assert.notEqual(p.state,p.verifier);
 assert.match(p.challenge,/^[A-Za-z0-9][A-Za-z0-9_-]{42}$/);
 assert.equal(p.challenge,createHash("sha256").update(p.verifier).digest("base64url"));
});

test("Web Crypto PKCE regenerates verifier rather than altering incompatible challenge",async()=>{
 const incompatible=[],compatible=[];
 for(let i=0;i<256&&(!incompatible.length||!compatible.length);i++){
  const v=i.toString(16).padStart(2,"0").repeat(32);
  const c=await s256(v);
  (/^[-_]/.test(c)?incompatible:compatible).push(i);
 }
 assert.ok(incompatible.length&&compatible.length);
 const values=[incompatible[0],compatible[0],255];
 let calls=0;
 const api={subtle:crypto.subtle,getRandomValues(bytes){bytes.fill(values[calls++]);return bytes;}};
 const p=await preparePkce(api);
 assert.equal(calls,3);
 assert.equal(p.verifier,compatible[0].toString(16).padStart(2,"0").repeat(32));
 assert.equal(p.challenge,await s256(p.verifier));
 let attempts=0;
 await assert.rejects(preparePkce({subtle:crypto.subtle,getRandomValues(bytes){attempts++;bytes.fill(incompatible[0]);return bytes;}}),/synthetic-pkce-exhausted/);
 assert.equal(attempts,32);
});

test("native Web Crypto PKCE interoperates with one-time synthetic browser transaction",async()=>{
 const p=await preparePkce();
 const storage=()=>{const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};};
 const local=storage(),session=storage(),locks={request:async(k,o,fn)=>fn({name:k})};
 const make=()=>new MockBrowserTransaction({local,session,locks,clock:()=>1000,deadline:500000});
 assert.equal(await make().register(true,async()=>"registered"),"registered");
 assert.equal(make().prepare({state:p.state,verifier:p.verifier,clientId:"synthetic-client"},true),true);
 const stored=JSON.parse([...session.map.values()][0]);
 assert.equal(stored.challenge,p.challenge);
 const resource="https://pmcp.gunesis.net/mcp";
 const callback=resource+"?code=synthetic-code&state="+p.state;
 const consumed=make().consume(callback,url=>url===resource,true,undefined,true);
 assert.equal(consumed.verifier,p.verifier);
 assert.equal(await s256(consumed.verifier),p.challenge);
 assert.equal(session.map.size,0);
 assert.equal(make().consume(callback,()=>true,true,undefined,true),undefined);
 assert.deepEqual([...local.map.values()],["attempted"]);
});
