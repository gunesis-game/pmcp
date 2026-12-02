// Test-only asynchronous transaction adapter; injected storage, clock and crypto.
import {StrictJson} from "../../src/schema/StrictJson.ts";
import {s256} from "./mock-web-crypto-pkce.mjs";
const resource="https://pmcp.gunesis.net/mcp";
const attempt="pmcp.phase85.attempt", transaction="pmcp.phase85.transaction";
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const client=v=>typeof v==="string"&&/^[A-Za-z0-9._~-]{1,1024}$/.test(v);
const challenge=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{42}$/.test(v);
export class MockAsyncBrowserTransaction {
 #local; #session; #clock; #deadline; #crypto;
 constructor({local,session,clock,deadline,cryptoApi=globalThis.crypto}){
  this.#local=local;this.#session=session;this.#clock=clock;this.#deadline=deadline;this.#crypto=cryptoApi;
 }
 #marked(){return this.#local.getItem(attempt)==="attempted";}
 #live(until){return Number.isSafeInteger(until)&&until<=this.#deadline&&this.#clock()<until&&until<=this.#clock()+300000;}
 async prepare({state,verifier,clientId},authorized,signal,deadline=this.#deadline){
  try{
   const until=Math.min(this.#clock()+300000,this.#deadline,deadline);
   if(signal?.aborted||authorized!==true||!this.#marked()||!this.#live(until)||!hex(state)||!hex(verifier)||!client(clientId)||this.#session.getItem(transaction)!==null)return false;
   const digest=await s256(verifier,this.#crypto);
   if(signal?.aborted||!challenge(digest)||!this.#live(until)||!this.#marked()||this.#session.getItem(transaction)!==null)return false;
   const raw=JSON.stringify({state,verifier,challenge:digest,clientId,until});
   this.#session.setItem(transaction,raw);
   return this.#session.getItem(transaction)===raw;
  }catch{return false;}
 }
 async consume(href,cleanup,authorized,expectedState,signal){
  // Even a storage exception must not prevent immediate attempted URL cleanup.
  let raw,cleared=false,clean=false;
  try{
   raw=this.#session.getItem(transaction);
   this.#session.removeItem(transaction);
   cleared=this.#session.getItem(transaction)===null;
  }catch{}
  try{clean=cleanup(resource)===true;}catch{}
  try{
   if(signal?.aborted||!cleared||!clean||!this.#marked()||authorized!==true||!raw||typeof href!=="string"||href.length>16384||!href.startsWith(resource+"?"))return;
   const url=new URL(href);
   if(url.origin+url.pathname!==resource||url.username||url.password||url.hash)return;
   const data=new StrictJson().decode(raw,2048);
   if(!data||Object.keys(data).sort().join(",")!=="challenge,clientId,state,until,verifier"||!hex(data.state)||!hex(data.verifier)||!challenge(data.challenge)||!client(data.clientId)||!this.#live(data.until))return;
   if(expectedState!==undefined&&data.state!==expectedState)return;
   const params=url.searchParams,code=params.get("code");
   if([...params].length!==2||params.getAll("state").length!==1||params.getAll("code").length!==1||params.get("state")!==data.state||!code||!/^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/.test(code))return;
   if(await s256(data.verifier,this.#crypto)!==data.challenge)return;
   if(signal?.aborted||!this.#live(data.until)||!this.#marked()||this.#session.getItem(transaction)!==null)return;
   return {clientId:data.clientId,verifier:data.verifier,code,until:data.until};
  }catch{return;}
 }
}
