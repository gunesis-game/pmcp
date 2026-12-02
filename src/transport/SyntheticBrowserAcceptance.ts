import {isIP} from "node:net";
import {OAuthError,OAuthErrorCode} from "@modelcontextprotocol/server";
import {CloudflareAssertionVerifier} from "../security/CloudflareAssertionVerifier.ts";
import {IdentityPermissions} from "../security/IdentityPermissions.ts";

const resource="https://pmcp.gunesis.net/mcp";
const deadline=Date.parse("2026-12-02T22:30:00Z");
const start="?pmcp_synthetic85b=start", transit="?pmcp_synthetic85b=transit";
const callback=/^\?pmcp_synthetic85b=callback&synthetic_code=synthetic85&state=[a-f0-9]{64}$/;
type Env=Readonly<Record<string,string|undefined>>;
const script=String.raw`
(async()=>{
 const key="pmcp.synthetic85b", deadline=Date.parse("2026-12-02T22:30:00Z");
 const message=document.getElementById("result"), button=document.getElementById("next");
 const url=new URL(location.href), mode=url.searchParams.get("pmcp_synthetic85b");
 const state=url.searchParams.get("state"), code=url.searchParams.get("synthetic_code");
 const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
 const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
 const digest=async value=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 const valid=r=>r&&/^[a-f0-9]{64}$/.test(r.state)&&/^[a-f0-9]{64}$/.test(r.verifier)&&/^[A-Za-z0-9_-]{43}$/.test(r.challenge)&&Number.isSafeInteger(r.until)&&Date.now()<r.until&&r.until<=deadline;
 try{
  history.replaceState(null,"",url.pathname);
  if(location.search||window.opener||Date.now()>=deadline)throw Error();
  if(mode==="start"){
   sessionStorage.removeItem(key);
   const verifier=random(), challenge=await digest(verifier);
   sessionStorage.setItem(key,JSON.stringify({state:random(),verifier,challenge,until:Math.min(Date.now()+300000,deadline)}));
   message.textContent="Synthetic state and PKCE S256 prepared. Continue in this tab.";
   button.hidden=false;button.onclick=()=>{button.disabled=true;location.replace("/mcp?pmcp_synthetic85b=transit");};
  }else if(mode==="transit"){
   const r=JSON.parse(sessionStorage.getItem(key)||"null");
   if(!valid(r)||await digest(r.verifier)!==r.challenge)throw Error();
   message.textContent="Synthetic data survived first navigation. Return to callback.";
   button.hidden=false;button.onclick=()=>{button.disabled=true;location.replace("/mcp?pmcp_synthetic85b=callback&synthetic_code=synthetic85&state="+r.state);};
  }else if(mode==="callback"){
   const raw=sessionStorage.getItem(key);sessionStorage.removeItem(key);
   const r=JSON.parse(raw||"null");
   if(code!=="synthetic85"||!valid(r)||state!==r.state||await digest(r.verifier)!==r.challenge||sessionStorage.getItem(key)!==null||location.search)throw Error();
   message.textContent="PASS: synthetic callback delivered; state matched; PKCE S256 retained; storage consumed; URL query removed.";
  }else throw Error();
 }catch{try{sessionStorage.removeItem(key);}catch{}message.textContent="FAIL: synthetic acceptance unavailable.";button.hidden=true;}
})();
`;
const categories=["synthetic_entered","peer_shared","peer_ordinary","configuration_rejected","edge_metadata_rejected","edge_audience_rejected","assertion_missing","assertion_rejected","verification_unavailable","synthetic_admitted","diagnostic_unavailable"] as const;
type Category=typeof categories[number];
export class SyntheticBrowserAcceptance {
 #verifier?:CloudflareAssertionVerifier;
 #config?:string;
 #busy=false;
 #window=-1;
 #count=0;
 readonly #clock:()=>number;
 readonly #sink:(line:string)=>void;
 constructor(clock:()=>number=Date.now,sink:(line:string)=>void=line=>console.log(line)){this.#clock=clock;this.#sink=sink;}
 #record(category:Category):void{
  try{if(categories.includes(category)&&this.#clock()<deadline)this.#sink(JSON.stringify({event:"pmcp_synthetic85b_browser",category}));}catch{}
 }
 async fetch(request:Request & {cf?:unknown},env:Env,audience:unknown):Promise<Response|undefined>{
  if(env.PMCP_FREE_TIER_VERIFIED!=="false"||this.#clock()>=deadline||request.signal.aborted||request.method!=="GET"||this.#busy)return;
  const url=new URL(request.url);
  if(url.origin+url.pathname!==resource||url.hash||!(url.search===start||url.search===transit||callback.test(url.search)))return;
  const window=Math.floor(this.#clock()/60000);
  if(window!==this.#window){this.#window=window;this.#count=0;}
  // All diagnostic traffic shares a single isolate-local budget, including marked peers.
  if(this.#count>=4)return;
  this.#count++;this.#busy=true;
  this.#record("synthetic_entered");
  try{
   const issuer=env.PMCP_ACCESS_ISSUER,aud=env.PMCP_ACCESS_AUDIENCE,grants=env.PMCP_READ_PRINCIPALS;
   if(env.PMCP_RESOURCE_URL!==resource||!issuer||!aud||!grants){this.#record("configuration_rejected");return;}
   const ip=request.headers.get("cf-connecting-ip")??"";
   if(!request.cf||typeof request.cf!=="object"||Array.isArray(request.cf)||!isIP(ip)||ip.includes("%")){this.#record("edge_metadata_rejected");return;}
   // Markers classify traffic, never confer identity or skip verification.
   this.#record(request.headers.has("cf-worker")||request.headers.has("x-real-ip")?"peer_shared":"peer_ordinary");
   if(audience!==aud){this.#record("edge_audience_rejected");return;}
   const assertion=request.headers.get("cf-access-jwt-assertion");
   if(!assertion){this.#record("assertion_missing");return;}
   const config=JSON.stringify([issuer,aud,grants]);
   try{
    if(!this.#verifier||this.#config!==config){
     this.#verifier=new CloudflareAssertionVerifier({issuer,audience:aud,permissions:new IdentityPermissions(grants.split(","),[])});
     this.#config=config;
    }
   }catch{this.#record("configuration_rejected");return;}
   try{await this.#verifier.verify(assertion,audience);}
   catch(error){this.#record(error instanceof OAuthError&&error.code===OAuthErrorCode.ServerError?"verification_unavailable":"assertion_rejected");return;}
   if(this.#clock()>=deadline||request.signal.aborted)return;
   const nonce=Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64");
   const response=new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PMCP synthetic acceptance</title><h1>PMCP synthetic acceptance</h1><p id="result">Checking synthetic browser state.</p><button id="next" hidden>Continue</button><script nonce="'+nonce+'">'+script+'</script></html>',{headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
    "Content-Security-Policy":"default-src 'none'; script-src 'nonce-"+nonce+"'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Cross-Origin-Opener-Policy":"same-origin"
   }});
   this.#record("synthetic_admitted");return response;
  }catch{this.#record("diagnostic_unavailable");return;}
  finally{this.#busy=false;}
 }
}
