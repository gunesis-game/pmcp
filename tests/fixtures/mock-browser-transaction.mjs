// Synthetic browser adapter. No global browser access, navigation or network.
import {createHash} from "node:crypto";
import {StrictJson} from "../../src/schema/StrictJson.ts";
const resource="https://pmcp.gunesis.net/mcp";
const attempt="pmcp.phase85.attempt", transaction="pmcp.phase85.transaction";
const hex=/^[a-f0-9]{64}$/;
const digest=v=>createHash("sha256").update(v).digest("base64url");
export class MockBrowserTransaction {
 #local; #session; #locks; #clock; #deadline;
 constructor({local,session,locks,clock,deadline}){
  this.#local=local;this.#session=session;this.#locks=locks;this.#clock=clock;this.#deadline=deadline;
 }
 async register(authorized,dispatch){
  if(authorized!==true||this.#clock()>=this.#deadline||typeof this.#locks?.request!=="function")return "blocked";
  try{
   return await this.#locks.request(attempt,{mode:"exclusive",ifAvailable:true},async lock=>{
    if(!lock||this.#clock()>=this.#deadline||this.#local.getItem(attempt)!==null)return "blocked";
    this.#local.setItem(attempt,"attempted");
    if(this.#local.getItem(attempt)!=="attempted"||this.#clock()>=this.#deadline)return "blocked";
    try{return await dispatch();}catch{return "registration-uncertain";}
   });
  }catch{return "registration-uncertain";}
 }
 prepare({state,verifier,clientId},authorized){
  try{
   if(authorized!==true||this.#clock()>=this.#deadline||typeof state!=="string"||typeof verifier!=="string"||!hex.test(state)||!hex.test(verifier)||typeof clientId!=="string"||! /^[A-Za-z0-9._~-]{1,1024}$/.test(clientId)||this.#session.getItem(transaction)!==null)return false;
   const value=JSON.stringify({state,verifier,challenge:digest(verifier),clientId,until:Math.min(this.#clock()+300000,this.#deadline)});
   this.#session.setItem(transaction,value);return this.#session.getItem(transaction)===value;
  }catch{return false;}
 }
 consume(href,cleanup,authorized,expectedState,continuation=false){
  try{
   // Remove transaction before parsing or admitting callback, even on failure.
   const raw=this.#session.getItem(transaction);this.#session.removeItem(transaction);
   const cleared=this.#session.getItem(transaction)===null;
   const clean=cleanup(resource)===true;
   if(!cleared||!clean||this.#local.getItem(attempt)!=="attempted"&&continuation||authorized!==true||!raw||this.#clock()>=this.#deadline||typeof href!=="string"||href.length>16384)return;
   const url=new URL(href);
   if(url.origin+url.pathname!==resource||url.username||url.password||url.hash||!href.startsWith(resource+"?"))return;
   const data=new StrictJson().decode(raw,2048);
   if(!data||Object.keys(data).sort().join(",")!=="challenge,clientId,state,until,verifier"||typeof data.state!=="string"||typeof data.verifier!=="string"||!hex.test(data.state)||!hex.test(data.verifier)||data.challenge!==digest(data.verifier)||typeof data.clientId!=="string"||! /^[A-Za-z0-9._~-]{1,1024}$/.test(data.clientId)||!Number.isSafeInteger(data.until)||data.until>this.#deadline||data.until>this.#clock()+300000||this.#clock()>=data.until)return;
   if(expectedState!==undefined&&data.state!==expectedState)return;
   const params=url.searchParams,code=params.get("code");
   if([...params].length!==2||params.getAll("state").length!==1||params.getAll("code").length!==1||params.get("state")!==data.state||!code||! /^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/.test(code))return;
   return {clientId:data.clientId,verifier:data.verifier,code,...(continuation?{until:data.until}: {})};
  }catch{return;}
 }
 static async read(body,signal){
  const reader=body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,text="",abort;
  try{
   const aborted=new Promise((_,reject)=>{abort=()=>reject(Error("synthetic-aborted"));signal.addEventListener("abort",abort,{once:true});});
   signal.throwIfAborted();
   while(true){
    const {done,value}=await Promise.race([reader.read(),aborted]);signal.throwIfAborted();
    if(done)break;
    if(!(value instanceof Uint8Array)||(size+=value.byteLength)>32768)throw Error("synthetic-limit");
    text+=decoder.decode(value,{stream:true});
   }
   return text+decoder.decode();
  }finally{
   signal.removeEventListener("abort",abort);
   // Cancellation must not hold the caller open if the source never settles.
   try{void reader.cancel().catch(()=>{});}catch{}
   reader.releaseLock();
  }
 }
}
