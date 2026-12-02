// Test-only asynchronous transaction adapter; injected storage, clock and crypto.
import {StrictJson} from "../../src/schema/StrictJson.ts";
import {s256} from "./mock-web-crypto-pkce.mjs";
const resource="https://pmcp.gunesis.net/mcp";
const attempt="pmcp.phase85.attempt", transaction="pmcp.phase85.transaction";
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const client=v=>typeof v==="string"&&/^[A-Za-z0-9._~-]{1,1024}$/.test(v);
const challenge=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{42}$/.test(v);
// Realm-local guard only; storage identity is injected in these synthetic tests.
const attemptedSessions=new WeakSet();
export class MockAsyncBrowserTransaction {
 #local; #session; #clock; #deadline; #crypto; #locks;
 constructor({local,session,clock,deadline,locks,cryptoApi=globalThis.crypto}){
  this.#local=local;this.#session=session;this.#clock=clock;this.#deadline=deadline;this.#crypto=cryptoApi;this.#locks=locks;
 }
 #marked(){return this.#local.getItem(attempt)==="attempted";}
 #live(until){return Number.isSafeInteger(until)&&until<=this.#deadline&&this.#clock()<until&&until<=this.#clock()+300000;}
 async prepare({state,verifier,clientId},authorized,signal,deadline=this.#deadline,staged=false){
  try{
   const until=Math.min(this.#clock()+300000,this.#deadline,deadline);
   if(signal?.aborted||authorized!==true||!this.#marked()||!this.#live(until)||!hex(state)||!hex(verifier)||!client(clientId)||this.#session.getItem(transaction)!==null)return false;
   const digest=await s256(verifier,this.#crypto);
   if(signal?.aborted||!challenge(digest)||!this.#live(until)||!this.#marked()||this.#session.getItem(transaction)!==null)return false;
   const raw=JSON.stringify({state,verifier,challenge:digest,clientId,until,ready:!staged});
   this.#session.setItem(transaction,raw);
   return !signal?.aborted&&this.#session.getItem(transaction)===raw;
  }catch{return false;}
 }
 // Commit is synchronous: only the owning preparation can publish a staged record.
 commit(state,signal){
  try{
   if(signal?.aborted||!this.#marked())return false;
   const raw=this.#session.getItem(transaction);
   const data=new StrictJson().decode(raw,2048);
   if(data.ready!==false||data.state!==state||!this.#live(data.until))return false;
   const ready=JSON.stringify({...data,ready:true});
   this.#session.setItem(transaction,ready);
   if(signal?.aborted||this.#session.getItem(transaction)!==ready){
    this.#local.setItem(attempt,"consumed");return false;
   }
   return true;
  }catch{
   try{this.#local.setItem(attempt,"consumed");}catch{}
   return false;
  }
 }
 async consume(href,cleanup,authorized,expectedState,signal){
  // Attempt URL cleanup synchronously, including denied or unavailable locks.
  let clean=false;
  try{clean=cleanup(resource)===true;}catch{}
  try{
   if(attemptedSessions.has(this.#session))return;
   attemptedSessions.add(this.#session);
   if(typeof this.#locks?.request!=="function")return;
   return await this.#locks.request(attempt,{mode:"exclusive",ifAvailable:true},async lock=>{
    if(!lock)return;
    return this.#consumeLocked(href,clean,authorized,expectedState,signal);
   });
  }catch{return;}
 }
 async #consumeLocked(href,clean,authorized,expectedState,signal){
  let raw,cleared=false,claimed=false;
  try{raw=this.#session.getItem(transaction);}catch{}
  try{
   if(raw&&this.#marked()){
    // Spend the persistent nonsecret marker before attempting physical erasure.
    this.#local.setItem(attempt,"consumed");
    claimed=this.#local.getItem(attempt)==="consumed";
   }
  }catch{}
  // A marker failure must not prevent independent session invalidation.
  try{
   this.#session.removeItem(transaction);
   cleared=this.#session.getItem(transaction)===null;
  }catch{}
  // If both primary operations fail, attempt a nonsecret tombstone.
  // Never treat this fallback as successful admission or physical erasure.
  if(!claimed&&!cleared){
   try{this.#session.setItem(transaction,"invalidated");}catch{}
  }
  try{
   if(signal?.aborted||!cleared||!clean||!claimed||authorized!==true||!raw||typeof href!=="string"||href.length>16384||!href.startsWith(resource+"?"))return;
   const url=new URL(href);
   if(url.origin+url.pathname!==resource||url.username||url.password||url.hash)return;
   const data=new StrictJson().decode(raw,2048);
   if(!data||Object.keys(data).sort().join(",")!=="challenge,clientId,ready,state,until,verifier"||data.ready!==true||!hex(data.state)||!hex(data.verifier)||!challenge(data.challenge)||!client(data.clientId)||!this.#live(data.until))return;
   if(expectedState!==undefined&&data.state!==expectedState)return;
   const params=url.searchParams,code=params.get("code");
   if([...params].length!==2||params.getAll("state").length!==1||params.getAll("code").length!==1||params.get("state")!==data.state||!code||!/^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/.test(code))return;
   if(await s256(data.verifier,this.#crypto)!==data.challenge)return;
   if(signal?.aborted||!this.#live(data.until)||this.#local.getItem(attempt)!=="consumed"||this.#session.getItem(transaction)!==null)return;
   return {clientId:data.clientId,verifier:data.verifier,code,until:data.until};
  }catch{return;}
 }
}
