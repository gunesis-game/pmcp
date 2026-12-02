// Mock-only state machine. No network transport, browser integration or runtime entry point.
import { createHash, randomBytes } from "node:crypto";

const resource = "https://pmcp.gunesis.net/mcp";
const issuer = "https://black-surf-581c.cloudflareaccess.com";
const tokenValue = v => typeof v === "string" && /^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/.test(v);
const challenge = verifier => createHash("sha256").update(verifier).digest("base64url");
export class MockOAuthAcceptance {
  #io; #marker; #lock; #clock; #deadline; #stage = "initial"; #client; #pending; #original; #extra; #baseline = false; #revoked = false;
  constructor({io, marker, lock, clock, deadline}) {
    this.#io=io; this.#marker=marker; this.#lock=lock; this.#clock=clock; this.#deadline=deadline;
  }
  get stage(){return this.#stage;}
  #live(){return this.#clock()<this.#deadline;}
  async register(authorized){
    if(!authorized||!this.#live()||this.#stage!=="initial")return "blocked";
    this.#stage="registration-attempted";
    try {
      return await this.#lock(async()=>{
        if(!this.#live()||this.#marker.has("attempt"))return "blocked";
        this.#marker.set("attempt",true);
        if(this.#marker.get("attempt")!==true)return "blocked";
        const response=await this.#io("register",{issuer,resource,redirect_uris:[resource],token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]});
        if(!this.#live()||!response||!tokenValue(response.client_id)||Object.hasOwn(response,"client_secret")||Object.hasOwn(response,"registration_access_token"))return "registration-uncertain";
        this.#client=response.client_id;this.#stage="registered";return "registered";
      });
    }catch{return "registration-uncertain";}
  }
  begin(authorized){
    if(!authorized||!this.#live()||this.#stage!=="registered")return;
    let verifier,c;
    do{verifier=randomBytes(32).toString("hex");c=challenge(verifier);}while(!/^[A-Za-z0-9]/.test(c));
    const state=randomBytes(32).toString("hex");
    this.#pending={state,verifier,until:Math.min(this.#clock()+300000,this.#deadline)};
    this.#stage="callback-pending";
    return {client_id:this.#client,redirect_uri:resource,resource,response_type:"code",state,code_challenge:c,code_challenge_method:"S256"};
  }
  async callback(query,authorized,clean){
    if(this.#stage!=="callback-pending")return "blocked";
    const pending=this.#pending;this.#pending=undefined;this.#stage="exchange-attempted";
    try{
      if(clean()!==true||!authorized||!this.#live()||this.#clock()>=pending.until)return "callback-rejected";
      const params=new URLSearchParams(query);
      if([...params].length!==2||params.getAll("state").length!==1||params.getAll("code").length!==1||params.get("state")!==pending.state||!tokenValue(params.get("code")))return "callback-rejected";
      const result=await this.#io("exchange",{client_id:this.#client,resource,redirect_uri:resource,grant_type:"authorization_code",code:params.get("code"),code_verifier:pending.verifier});
      if(!result||!tokenValue(result.access_token)||!tokenValue(result.refresh_token)||result.token_type?.toLowerCase()!=="bearer"||!Number.isSafeInteger(result.expires_in)||result.expires_in<=0||result.expires_in>900)return "issuance-uncertain";
      this.#original=Object.freeze({access:result.access_token,refresh:result.refresh_token,until:this.#clock()+result.expires_in*1000});
      this.#stage="issued";return this.#live()?"issued":"containment-required";
    }catch{return "issuance-uncertain";}
  }
  async #bearer(token){
    return this.#io("bearer",{resource,credentials:"omit",redirect:"error",...(token===undefined?{}:{authorization:"Bearer "+token})});
  }
  async baseline(){
    if(!this.#live()||this.#stage!=="issued"||this.#clock()>=this.#original.until)return "blocked";
    this.#stage="baseline-attempted";
    try{
      if(await this.#bearer(undefined)!=="rejected"||await this.#bearer("synthetic-invalid")!=="rejected"||await this.#bearer(this.#original.access)!=="verified"||!this.#live()||this.#clock()>=this.#original.until)return "containment-required";
      this.#baseline=true;return "baseline-passed";
    }catch{return "containment-required";}
  }
  async revoke(authorized){
    if(!authorized||!this.#original||this.#revoked||!["issued","baseline-attempted"].includes(this.#stage))return "blocked";
    this.#stage="revocation-attempted";
    try{
      this.#revoked=await this.#io("revoke",{client_id:this.#client,token:this.#original.refresh,token_type_hint:"refresh_token"})==="acknowledged";
      return this.#revoked?"revocation-acknowledged":"containment-required";
    }catch{return "containment-required";}
  }
  async replay(){
    if(!this.#live()||!this.#baseline||!this.#revoked||this.#stage!=="revocation-attempted"||this.#clock()>=this.#original.until)return "blocked";
    this.#stage="replay-attempted";
    let access="inconclusive",refresh="inconclusive";
    try{access=await this.#bearer(this.#original.access);}catch{}
    try{
      const result=await this.#io("refresh",{client_id:this.#client,resource,grant_type:"refresh_token",refresh_token:this.#original.refresh});
      if(result?.error==="invalid_grant"&&!result.access_token&&!result.refresh_token)refresh="rejected";
      else if(result?.access_token||result?.refresh_token){this.#extra=result;refresh="accepted";}
    }catch{}
    if(access==="rejected"&&refresh==="rejected"&&this.#live()&&this.#clock()<this.#original.until){this.#stage="passed";this.#original=undefined;return "passed";}
    return "containment-required";
  }
}
