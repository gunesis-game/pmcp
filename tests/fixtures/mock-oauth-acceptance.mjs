// Mock-only state machine. No network transport, browser integration or runtime entry point.
import { createHash, randomBytes } from "node:crypto";
import { preparePkce } from "./mock-web-crypto-pkce.mjs";

const resource = "https://pmcp.gunesis.net/mcp";
const issuer = "https://black-surf-581c.cloudflareaccess.com";
const tokenValue = v => typeof v === "string" && /^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/.test(v);
const challenge = verifier => createHash("sha256").update(verifier).digest("base64url");
export class MockOAuthAcceptance {
  #io; #browser; #asyncBrowser; #crypto; #cryptoTimeout; #marker; #lock; #clock; #deadline; #stage = "initial"; #client; #pending; #original; #recovery = new Map(); #unknownGrant = false; #baseline = false; #revoked = false;
  constructor({io, marker, lock, clock, deadline, browser, asyncBrowser=false, cryptoApi=globalThis.crypto, cryptoTimeout=3000}) {
    if(asyncBrowser&&(!browser||!Number.isSafeInteger(cryptoTimeout)||cryptoTimeout<1||cryptoTimeout>10000))throw Error("mock-async-config");
    this.#asyncBrowser=asyncBrowser;this.#crypto=cryptoApi;this.#cryptoTimeout=cryptoTimeout;
    this.#io=io; this.#browser=browser; this.#marker=marker; this.#lock=lock; this.#clock=clock; this.#deadline=deadline;
  }
  get stage(){return this.#stage;}
  get unknownGrant(){return this.#unknownGrant;}
  #live(){return this.#clock()<this.#deadline;}
  #usable(){return this.#live()&&this.#original&&this.#clock()<this.#original.until;}
  #capture(result){
    for(const [field,hint] of [["refresh_token","refresh_token"],["access_token","access_token"]]){
      const value=result?.[field];
      if(tokenValue(value)&&!this.#recovery.has(value))this.#recovery.set(value,hint);
    }
  }
  async register(authorized){
    if(authorized!==true||!this.#live()||this.#stage!=="initial")return "blocked";
    this.#stage="registration-attempted";
    try {
      const dispatch=async()=>{
        if(!this.#live())return "blocked";
        const response=await this.#io("register",{issuer,resource,redirect_uris:[resource],token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]});
        if(!this.#live()||!response||!tokenValue(response.client_id)||Object.hasOwn(response,"client_secret")||Object.hasOwn(response,"registration_access_token"))return "registration-uncertain";
        this.#client=response.client_id;this.#stage="registered";return "registered";
      };
      if(this.#browser)return await this.#browser.register(true,dispatch);
      return await this.#lock(async()=>{
        if(!this.#live()||this.#marker.has("attempt"))return "blocked";
        this.#marker.set("attempt",true);
        if(this.#marker.get("attempt")!==true)return "blocked";
        return dispatch();
      });
    }catch{return "registration-uncertain";}
  }
  begin(authorized){
    if(this.#asyncBrowser||authorized!==true||!this.#live()||this.#stage!=="registered")return;
    let verifier,c;
    for(let i=0;i<32;i++){verifier=randomBytes(32).toString("hex");c=challenge(verifier);if(/^[A-Za-z0-9]/.test(c))break;}
    if(!this.#live()||! /^[A-Za-z0-9]/.test(c))return;
    const state=randomBytes(32).toString("hex");
    if(this.#browser){
      if(!this.#browser.prepare({state,verifier,clientId:this.#client},true)){this.#stage="transaction-failed";return;}
      this.#pending={state,until:Math.min(this.#clock()+300000,this.#deadline)};
    }else this.#pending={state,verifier,until:Math.min(this.#clock()+300000,this.#deadline)};
    this.#stage="callback-pending";
    return {client_id:this.#client,redirect_uri:resource,resource,response_type:"code",state,code_challenge:c,code_challenge_method:"S256"};
  }
  // Cancellation cannot interrupt native digest, so its result is excluded and
  // the adapter also receives the signal to prevent a late storage write.
  async #bounded(operation,external){
    const controller=new AbortController();
    const abort=()=>controller.abort();
    let timer,rejectAbort;
    const stopped=new Promise((_,reject)=>{rejectAbort=()=>reject(Error("mock-crypto-cancelled"));controller.signal.addEventListener("abort",rejectAbort,{once:true});});
    external?.addEventListener("abort",abort,{once:true});
    if(external?.aborted)abort();
    try{
      timer=setTimeout(abort,this.#cryptoTimeout);
      return await Promise.race([stopped,operation(controller.signal)]);
    }finally{
      clearTimeout(timer);external?.removeEventListener("abort",abort);
      controller.signal.removeEventListener("abort",rejectAbort);
      controller.abort();
    }
  }
  async beginAsync(authorized,signal){
    if(!this.#asyncBrowser||authorized!==true||!this.#live()||this.#stage!=="registered"||signal?.aborted)return;
    this.#stage="preparation-running";
    const until=Math.min(this.#clock()+300000,this.#deadline);
    try{
      const p=await this.#bounded(async inner=>{
        const value=await preparePkce(this.#crypto);
        if(inner.aborted||!this.#live()||this.#clock()>=until)return;
        if(!await this.#browser.prepare({...value,clientId:this.#client},true,inner,until,true))return;
        if(inner.aborted||!this.#live()||this.#clock()>=until)return;
        return value;
      },signal);
      if(!p||signal?.aborted||!this.#live()||this.#clock()>=until)return;
      if(this.#browser.commit(p.state,signal)!==true)return;
      this.#pending={state:p.state,until};
      this.#stage="callback-pending";
      return {client_id:this.#client,redirect_uri:resource,resource,response_type:"code",state:p.state,code_challenge:p.challenge,code_challenge_method:"S256"};
    }catch{return;}
    finally{if(this.#stage==="preparation-running")this.#stage="transaction-failed";}
  }
  async callback(query,authorized,clean,signal){
    const fresh=this.#stage==="initial"&&!!this.#browser;
    if(!fresh&&this.#stage!=="callback-pending")return "blocked";
    const pending=this.#pending;this.#pending=undefined;this.#stage="exchange-running";
    try{
      let code,verifier,until=pending?.until;
      if(this.#browser){
        const consumed=this.#asyncBrowser
          ?await this.#bounded(inner=>this.#browser.consume(query,clean,authorized,pending?.state,inner),signal).catch(()=>undefined)
          :this.#browser.consume(query,clean,authorized,pending?.state,fresh);
        if(!consumed||signal?.aborted||(!fresh&&consumed.clientId!==this.#client))return "callback-rejected";
        if(fresh){this.#client=consumed.clientId;until=consumed.until;}
        else if(this.#asyncBrowser)until=Math.min(until,consumed.until);
        ({code,verifier}=consumed);
      }else{
        if(clean()!==true||authorized!==true||!this.#live()||this.#clock()>=pending.until)return "callback-rejected";
        if(typeof query!=="string"||query.length>16384)return "callback-rejected";
        const params=new URLSearchParams(query);
        if([...params].length!==2||params.getAll("state").length!==1||params.getAll("code").length!==1||params.get("state")!==pending.state||!tokenValue(params.get("code")))return "callback-rejected";
        code=params.get("code");verifier=pending.verifier;
      }
      const started=this.#clock();
      if(signal?.aborted||!this.#live()||!Number.isSafeInteger(until)||started>=until)return "callback-rejected";
      this.#unknownGrant=true;
      const result=await this.#io("exchange",{client_id:this.#client,resource,redirect_uri:resource,grant_type:"authorization_code",code,code_verifier:verifier});
      this.#capture(result);
      if(!result||!tokenValue(result.access_token)||!tokenValue(result.refresh_token)||typeof result.token_type!=="string"||result.token_type.toLowerCase()!=="bearer"||!Number.isSafeInteger(result.expires_in)||result.expires_in<=0||result.expires_in>900)return "issuance-uncertain";
      this.#original=Object.freeze({access:result.access_token,refresh:result.refresh_token,until:started+result.expires_in*1000});
      this.#unknownGrant=false;
      this.#stage="issued";return this.#usable()?"issued":"containment-required";
    }catch{return "issuance-uncertain";}
    finally{if(this.#stage==="exchange-running")this.#stage="exchange-attempted";}
  }
  async #bearer(token){
    return this.#io("bearer",{resource,credentials:"omit",redirect:"error",...(token===undefined?{}:{authorization:"Bearer "+token})});
  }
  async baseline(){
    if(!this.#live()||this.#stage!=="issued"||this.#clock()>=this.#original.until)return "blocked";
    this.#stage="baseline-running";
    try{
      for(const [token,expected] of [[undefined,"rejected"],["synthetic-invalid","rejected"],[this.#original.access,"verified"]]){
        if(!this.#usable()||await this.#bearer(token)!==expected||!this.#usable())return "containment-required";
      }
      this.#baseline=true;return "baseline-passed";
    }catch{return "containment-required";}
    finally{this.#stage="baseline-attempted";}
  }
  async revoke(authorized){
    if(authorized!==true||!this.#original||this.#revoked||!["issued","baseline-attempted"].includes(this.#stage))return "blocked";
    this.#stage="revocation-running";
    try{
      this.#revoked=await this.#io("revoke",{client_id:this.#client,token:this.#original.refresh,token_type_hint:"refresh_token"})==="acknowledged";
      return this.#revoked?"revocation-acknowledged":"containment-required";
    }catch{return "containment-required";}
    finally{this.#stage="revocation-attempted";}
  }
  async replay(){
    if(!this.#live()||!this.#baseline||!this.#revoked||this.#stage!=="revocation-attempted"||this.#clock()>=this.#original.until)return "blocked";
    this.#stage="replay-running";
    let access="inconclusive",refresh="inconclusive";
    try{access=await this.#bearer(this.#original.access);}catch{}
    try{
      if(!this.#usable()){this.#stage="replay-attempted";return "containment-required";}
      this.#unknownGrant=true;
      const result=await this.#io("refresh",{client_id:this.#client,resource,grant_type:"refresh_token",refresh_token:this.#original.refresh});
      if(result?.error==="invalid_grant"&&!result.access_token&&!result.refresh_token){refresh="rejected";this.#unknownGrant=false;}
      else if(result?.access_token||result?.refresh_token){this.#capture(result);refresh="accepted";if(tokenValue(result.access_token)&&tokenValue(result.refresh_token))this.#unknownGrant=false;}
    }catch{}
    if(access==="rejected"&&refresh==="rejected"&&this.#live()&&this.#clock()<this.#original.until){this.#stage="passed";this.#original=undefined;this.#recovery.clear();return "passed";}
    this.#stage="replay-attempted";return "containment-required";
  }
  // Explicit mock-only cleanup, never an acceptance result. One attempt per known credential.
  async contain(authorized){
    if(authorized!==true||!["exchange-attempted","issued","baseline-attempted","revocation-attempted","replay-attempted"].includes(this.#stage)||(!this.#recovery.size&&!this.#unknownGrant))return "blocked";
    this.#stage="containment-running";
    let acknowledged=true;
    for(const [token,hint] of this.#recovery){
      try{if(await this.#io("contain",{client_id:this.#client,token,token_type_hint:hint})!=="acknowledged")acknowledged=false;}catch{acknowledged=false;}
    }
    this.#stage="containment-attempted";
    return acknowledged&&!this.#unknownGrant?"containment-acknowledged":"containment-unresolved";
  }
}
