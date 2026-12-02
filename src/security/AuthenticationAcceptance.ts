import { CloudflareAssertionVerifier } from "./CloudflareAssertionVerifier.ts";
import { IdentityPermissions } from "./IdentityPermissions.ts";
import { RateLimiter } from "./RateLimiter.ts";
import { ConcurrencyLimiter } from "./ConcurrencyLimiter.ts";
import { OAuthError, OAuthErrorCode, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";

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
      // Never parse the request body, invoke MCP methods, return raw claims,
      // expose credentials or suggest that knowledge admission is enabled.
      if(request.signal.aborted||!AuthenticationAcceptance.enabled(env)||identity.expiresAt<=Date.now()/1000)return response(503);
      return Response.json({authentication:"verified",read:identity.scopes.includes("pmcp:read"),write:identity.scopes.includes("pmcp:write"),knowledge:"disabled"},{headers:{"Cache-Control":"no-store"}});
    }catch(error){
      return response(error instanceof OAuthError&&error.code===OAuthErrorCode.InvalidToken?401:503,stage);
    }finally{await release?.();}
  }
}
