// Test-only response adapter. The injected dispatcher returns synthetic envelopes;
// no fetch, URL navigation, provider credentials, or production imports.
import { Buffer } from "node:buffer";
import { StrictJson } from "../../src/schema/StrictJson.ts";
const operations=new Set(["register","exchange","bearer","revoke","refresh","contain"]);
const jsonOperations=new Set(["register","exchange","refresh"]);
const maxBytes=32768;
function decode(response){
 if(typeof response.body!=="string"||Buffer.byteLength(response.body,"utf8")>maxBytes||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.contentType??""))throw Error("mock-response-invalid");
 const result=new StrictJson().decode(response.body,maxBytes);
 if(!result||typeof result!=="object"||Array.isArray(result))throw Error("mock-response-invalid");
 return result;
}
export class MockOAuthTransport {
 #dispatch; #timeout;
 constructor(dispatch,timeout=1000){
  if(typeof dispatch!=="function"||!Number.isSafeInteger(timeout)||timeout<1||timeout>10000)throw Error("mock-config-invalid");
  this.#dispatch=dispatch;this.#timeout=timeout;
 }
 async request(kind,data){
  if(!operations.has(kind))throw Error("mock-operation-invalid");
  const controller=new AbortController();
  let timer;
  try{
   const response=await Promise.race([
    new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error("mock-timeout"));},this.#timeout);}),
    Promise.resolve().then(()=>this.#dispatch(kind,data,controller.signal))
   ]);
   if(controller.signal.aborted||!response||response.redirected!==false||response.cors!==true||!Number.isInteger(response.status))throw Error("mock-response-unavailable");
   if(kind==="bearer"){
    if(response.status===200&&response.body==="AUTH_VERIFIED"&&response.assertionVerified===true)return "verified";
    if(response.status===401&&response.bearerRejection===true&&response.body==="INVALID_TOKEN")return "rejected";
    return "unavailable";
   }
   if(kind==="revoke"||kind==="contain")return response.status===200?"acknowledged":"unavailable";
   if(jsonOperations.has(kind)){
    if(kind==="register"&&response.status===201||kind!=="register"&&response.status===200)return decode(response);
    if(kind==="refresh"&&response.status===400){
     const result=decode(response);
     if(result.error==="invalid_grant"&&!Object.hasOwn(result,"access_token")&&!Object.hasOwn(result,"refresh_token"))return {error:"invalid_grant"};
    }
   }
   throw Error("mock-response-unavailable");
  }catch{throw Error("mock-operation-inconclusive");}
  finally{clearTimeout(timer);controller.abort();}
 }
}
