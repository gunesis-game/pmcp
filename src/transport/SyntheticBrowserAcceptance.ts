import {isIP} from "node:net";
import {CloudflareAssertionVerifier} from "../security/CloudflareAssertionVerifier.ts";
import {IdentityPermissions} from "../security/IdentityPermissions.ts";

const resource="https://pmcp.gunesis.net/mcp";
const deadline=Date.parse("2026-12-02T21:25:00Z");
const start="?pmcp_synthetic85=start", transit="?pmcp_synthetic85=transit";
const callback=/^\?pmcp_synthetic85=callback&synthetic_code=synthetic85&state=[a-f0-9]{64}$/;
type Env=Readonly<Record<string,string|undefined>>;
const script=String.raw`
(async()=>{
 const key="pmcp.synthetic85", deadline=Date.parse("2026-12-02T21:25:00Z");
 const message=document.getElementById("result"), button=document.getElementById("next");
 const url=new URL(location.href), mode=url.searchParams.get("pmcp_synthetic85");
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
   button.hidden=false;button.onclick=()=>{button.disabled=true;location.replace("/mcp?pmcp_synthetic85=transit");};
  }else if(mode==="transit"){
   const r=JSON.parse(sessionStorage.getItem(key)||"null");
   if(!valid(r)||await digest(r.verifier)!==r.challenge)throw Error();
   message.textContent="Synthetic data survived first navigation. Return to callback.";
   button.hidden=false;button.onclick=()=>{button.disabled=true;location.replace("/mcp?pmcp_synthetic85=callback&synthetic_code=synthetic85&state="+r.state);};
  }else if(mode==="callback"){
   const raw=sessionStorage.getItem(key);sessionStorage.removeItem(key);
   const r=JSON.parse(raw||"null");
   if(code!=="synthetic85"||!valid(r)||state!==r.state||await digest(r.verifier)!==r.challenge||sessionStorage.getItem(key)!==null||location.search)throw Error();
   message.textContent="PASS: synthetic callback delivered; state matched; PKCE S256 retained; storage consumed; URL query removed.";
  }else throw Error();
 }catch{try{sessionStorage.removeItem(key);}catch{}message.textContent="FAIL: synthetic acceptance unavailable.";button.hidden=true;}
})();
`;
export class SyntheticBrowserAcceptance {
 #verifier?:CloudflareAssertionVerifier;
 #config?:string;
 #busy=false;
 readonly #clock:()=>number;
 constructor(clock:()=>number=Date.now){this.#clock=clock;}
 async fetch(request:Request & {cf?:unknown},env:Env,audience:unknown):Promise<Response|undefined>{
  try{
   if(env.PMCP_FREE_TIER_VERIFIED!=="false"||env.PMCP_RESOURCE_URL!==resource||this.#clock()>=deadline||request.signal.aborted||request.method!=="GET")return;
   const url=new URL(request.url);
   if(url.origin+url.pathname!==resource||url.hash||!(url.search===start||url.search===transit||callback.test(url.search)))return;
   if(!request.cf||typeof request.cf!=="object"||Array.isArray(request.cf)||!isIP(request.headers.get("cf-connecting-ip")??"")||request.headers.has("cf-worker")||request.headers.has("x-real-ip"))return;
   const issuer=env.PMCP_ACCESS_ISSUER, aud=env.PMCP_ACCESS_AUDIENCE, grants=env.PMCP_READ_PRINCIPALS;
   const assertion=request.headers.get("cf-access-jwt-assertion");
   if(!issuer||!aud||!grants||!assertion||audience!==aud||this.#busy)return;
   const config=JSON.stringify([issuer,aud,grants]);
   if(!this.#verifier||this.#config!==config){
    this.#verifier=new CloudflareAssertionVerifier({issuer,audience:aud,permissions:new IdentityPermissions(grants.split(","),[])});
    this.#config=config;
   }
   this.#busy=true;
   try{await this.#verifier.verify(assertion,audience);}finally{this.#busy=false;}
   if(this.#clock()>=deadline||request.signal.aborted)return;
   const nonce=Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64");
   return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PMCP synthetic acceptance</title><h1>PMCP synthetic acceptance</h1><p id="result">Checking synthetic browser state.</p><button id="next" hidden>Continue</button><script nonce="'+nonce+'">'+script+'</script></html>',{headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
    "Content-Security-Policy":"default-src 'none'; script-src 'nonce-"+nonce+"'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Cross-Origin-Opener-Policy":"same-origin"
   }});
  }catch{return;}
 }
}
