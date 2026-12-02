import {isIP} from "node:net";
import {OAuthError,OAuthErrorCode} from "@modelcontextprotocol/server";
import {CloudflareAssertionVerifier} from "../security/CloudflareAssertionVerifier.ts";
import {IdentityPermissions} from "../security/IdentityPermissions.ts";

const resource="https://pmcp.gunesis.net/mcp";
const target=resource+"?pmcp_synthetic85=diagnose";
const deadline=Date.parse("2026-12-02T22:20:00Z");
const categories=["synthetic_entered","configuration_rejected","edge_metadata_rejected","subrequest_rejected","edge_audience_rejected","assertion_missing","assertion_rejected","verification_unavailable","synthetic_admitted","diagnostic_unavailable"] as const;
type Category=typeof categories[number];
type Env=Readonly<Record<string,string|undefined>>;

export class SyntheticAdmissionDiagnostic {
 readonly #clock:()=>number;
 readonly #sink:(line:string)=>void;
 #window=-1;
 #count=0;
 #busy=false;
 #verifier?:CloudflareAssertionVerifier;
 #config?:string;
 constructor(clock:()=>number=Date.now,sink:(line:string)=>void=line=>console.log(line)){
  this.#clock=clock;this.#sink=sink;
 }
 #record(category:Category):void{
  try{if(categories.includes(category)&&this.#clock()<deadline)this.#sink(JSON.stringify({event:"pmcp_synthetic85_admission",category}));}catch{}
 }
 async inspect(request:Request & {cf?:unknown},env:Env,audience:unknown):Promise<void>{
  // No response or admission decision is ever returned to the caller.
  if(request.method!=="GET"||request.url!==target||env.PMCP_FREE_TIER_VERIFIED!=="false"||request.signal.aborted||this.#clock()>=deadline||this.#busy)return;
  const window=Math.floor(this.#clock()/60000);
  if(window!==this.#window){this.#window=window;this.#count=0;}
  if(this.#count>=2)return;
  this.#count++;this.#busy=true;
  this.#record("synthetic_entered");
  try{
   const issuer=env.PMCP_ACCESS_ISSUER,aud=env.PMCP_ACCESS_AUDIENCE,grants=env.PMCP_READ_PRINCIPALS;
   if(env.PMCP_RESOURCE_URL!==resource||!issuer||!aud||!grants){this.#record("configuration_rejected");return;}
   const ip=request.headers.get("cf-connecting-ip")??"";
   if(!request.cf||typeof request.cf!=="object"||Array.isArray(request.cf)||!isIP(ip)||ip.includes("%")){this.#record("edge_metadata_rejected");return;}
   if(request.headers.has("cf-worker")||request.headers.has("x-real-ip")){this.#record("subrequest_rejected");return;}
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
   catch(error){
    this.#record(error instanceof OAuthError&&error.code===OAuthErrorCode.ServerError?"verification_unavailable":"assertion_rejected");return;
   }
   if(!request.signal.aborted)this.#record("synthetic_admitted");
  }catch{this.#record("diagnostic_unavailable");}
  finally{this.#busy=false;}
 }
}
