import { CloudflareAssertionVerifier } from "./CloudflareAssertionVerifier.ts";
import { IdentityPermissions } from "./IdentityPermissions.ts";
import { RateLimiter } from "./RateLimiter.ts";
import { ConcurrencyLimiter } from "./ConcurrencyLimiter.ts";
import { BoundedResponse } from "./BoundedResponse.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { Server, createMcpHandler, OAuthError, OAuthErrorCode, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";

type Environment=Readonly<Record<string,string|undefined>>;

/** Temporary, disabled-by-default authentication acceptance. No database or MCP
 * application dependency. Remove after the authorized live evidence collection. */
export class AuthenticationAcceptance {
  readonly #rate=new RateLimiter({ingressPerMinute:6,ingressGlobalPerMinute:30,principalPerMinute:6,operations:{}},128);
  readonly #slots=new ConcurrencyLimiter({global:1,principal:1,ingress:2,authentication:1});
  #configuration?:string;
  #verifier?:CloudflareAssertionVerifier;
  #verificationStage="AUTH_UNAVAILABLE";

  static enabled(env:Environment,now=Date.now()):boolean{
    const value=env.PMCP_AUTH_ACCEPTANCE_UNTIL;
    if(env.PMCP_FREE_TIER_VERIFIED!=="false"||typeof value!=="string"||!/^\d{13}$/.test(value))return false;
    const until=Number(value);
    return Number.isSafeInteger(now)&&until>now&&until-now<=900000;
  }

  async fetch(request:Request,env:Environment,peer:string,edgeAudience:unknown):Promise<Response>{
    const response=(status:number,stage="AUTH_UNAVAILABLE")=>new Response(status===401?"AUTH_DENIED":status===503?stage:"Request unavailable.",{status,headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"}});
    let release:(()=>Promise<void>)|undefined;
    let stage="AUTH_UNAVAILABLE";
    try{
      if(!AuthenticationAcceptance.enabled(env)||request.signal.aborted)return response(503,"WINDOW_INACTIVE");
      const url=new URL(request.url);
      if(url.href!==env.PMCP_RESOURCE_URL||url.pathname!=="/mcp"||!["GET","POST"].includes(request.method))return response(405);
      if(hostHeaderValidationResponse(request,[url.host])||originValidationResponse(request,[]))return response(403);
      if(!(await this.#rate.ingress(peer)).allowed)return response(429);
      release=await this.#slots.authentication();
      if(!release)return response(429);
      if(request.signal.aborted||!AuthenticationAcceptance.enabled(env))return response(503,"WINDOW_INACTIVE");
      stage="CONFIG_UNAVAILABLE";
      const issuer=env.PMCP_ACCESS_ISSUER,audience=env.PMCP_ACCESS_AUDIENCE,read=env.PMCP_READ_PRINCIPALS,write=env.PMCP_WRITE_PRINCIPALS;
      if(!issuer||!audience||typeof read!=="string"||typeof write!=="string")return response(503,stage);
      const key=JSON.stringify([issuer,audience,read,write,env.PMCP_AUTH_ACCEPTANCE_UNTIL]);
      if(this.#configuration!==key){
        this.#verifier=new CloudflareAssertionVerifier({issuer,audience,permissions:new IdentityPermissions(read?read.split(","):[],write?write.split(","):[])},undefined,stage=>{this.#verificationStage=stage+"_UNAVAILABLE";});
        this.#configuration=key;
      }
      stage="AUTH_UNAVAILABLE";
      this.#verificationStage="AUTH_UNAVAILABLE";
      let identity:Awaited<ReturnType<CloudflareAssertionVerifier["verify"]>>;
      try{identity=await this.#verifier!.verify(request.headers.get("cf-access-jwt-assertion")??"",edgeAudience);}
      catch(error){stage=this.#verificationStage;throw error;}
      stage="AUTH_UNAVAILABLE";
      if(request.signal.aborted||!AuthenticationAcceptance.enabled(env))return response(503,"WINDOW_INACTIVE");
      if(!(await this.#rate.operation(identity.principal,"acceptance")).allowed)return response(429);
      // Browser evidence is closed. Only explicitly selected protocol mode may
      // parse a bounded MCP request; neither mode can start knowledge services.
      if(request.signal.aborted||!AuthenticationAcceptance.enabled(env)||identity.expiresAt<=Date.now()/1000)return response(503);
      if(env.PMCP_AUTH_ACCEPTANCE_MODE==="mcp")return await this.#protocol(request,env,identity.expiresAt);
      if(env.PMCP_AUTH_ACCEPTANCE_MODE!==undefined)return response(503,"CONFIG_UNAVAILABLE");
      return Response.json({authentication:"verified",read:identity.scopes.includes("pmcp:read"),write:identity.scopes.includes("pmcp:write"),knowledge:"disabled"},{headers:{"Cache-Control":"no-store"}});
    }catch(error){
      return response(error instanceof OAuthError&&error.code===OAuthErrorCode.InvalidToken?401:503,stage);
    }finally{await release?.();}
  }

  async #protocol(request:Request,env:Environment,expiresAt:number):Promise<Response>{
    const unavailable=()=>new Response("Request unavailable.",{status:503,headers:{"Cache-Control":"no-store"}});
    if(request.method!=="POST")return new Response(null,{status:405,headers:{Allow:"POST","Cache-Control":"no-store"}});
    const remaining=Math.min(Number(env.PMCP_AUTH_ACCEPTANCE_UNTIL)-Date.now(),expiresAt*1000-Date.now(),5000);
    if(remaining<=0)return unavailable();
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(remaining)]);
    const limit=16384;
    const reject=(status:number)=>new Response("Request unavailable.",{status,headers:{"Cache-Control":"no-store"}});
    if(request.headers.has("mcp-session-id")||request.headers.has("upgrade")||request.headers.has("expect"))return reject(400);
    if(request.headers.has("content-encoding")&&request.headers.get("content-encoding")!=="identity")return reject(415);
    const length=request.headers.get("content-length");
    if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))return reject(413);
    let bytes:Buffer;
    try{
      const body=request.body?await BoundedResponse.bytes(request.body,limit,signal):undefined;
      if(body===undefined)return reject(413);
      if(length!==null&&Number(length)!==body.length)return reject(400);
      const decoded=new StrictJson().decode(new TextDecoder("utf-8",{fatal:true}).decode(body),limit);
      if(!decoded||typeof decoded!=="object"||Array.isArray(decoded))return reject(400);
      bytes=body;
    }catch{return reject(400);}
    signal.throwIfAborted();
    const handler=createMcpHandler(async()=>{
      const server=new Server({name:"pmcp-acceptance",version:"0.1.0"},{capabilities:{tools:{}},jsonSchemaValidator:new CfWorkerJsonSchemaValidator()});
      server.setRequestHandler("tools/list",()=>({tools:[]}));
      // No tools/call handler, no production application, no storage imports.
      return server;
    },{responseMode:"json",maxRequestBodySize:limit});
    try{
      const result=await handler.fetch(new Request(request.url,{method:"POST",headers:request.headers,body:bytes,signal}));
      const body=result.body?await BoundedResponse.bytes(result.body,limit,signal):null;
      if(body===undefined||signal.aborted||!AuthenticationAcceptance.enabled(env)||expiresAt<=Date.now()/1000)return unavailable();
      const headers=new Headers(result.headers);
      headers.delete("set-cookie");headers.delete("content-length");headers.set("Cache-Control","no-store");
      return new Response(body,{status:result.status,headers});
    }finally{await handler.close();}
  }
}
