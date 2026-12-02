import { DatabaseConsumptionBudget } from "../storage/DatabaseConsumptionBudget.ts";
import { BoundedKnowledgeDatabase } from "../storage/BoundedKnowledgeDatabase.ts";
import { KnowledgeTools } from "../tools/KnowledgeTools.ts";
import { McpEndpoint } from "../transport/McpEndpoint.ts";
import { CloudflareAssertionVerifier } from "../security/CloudflareAssertionVerifier.ts";
import { IdentityPermissions } from "../security/IdentityPermissions.ts";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { OAuthGate } from "../security/OAuthGate.ts";
import { OAuthTokenVerifier } from "../security/OAuthTokenVerifier.ts";
import { TokenIntrospection } from "../security/TokenIntrospection.ts";
import { SecurityLog } from "../security/SecurityLog.ts";
import { RateLimiter } from "../security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../security/ConcurrencyLimiter.ts";
import { KnowledgeSchema } from "../storage/KnowledgeSchema.ts";
import { NodeHttpListener } from "../transport/NodeHttpListener.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";

type BaseConfig={database:KnowledgeDatabase;consumption?:DatabaseConsumptionBudget;resource:string;origins:string[]};
type Config=BaseConfig & {issuer:string;jwksUri:string;introspection:{endpoint:string;clientId:string;clientSecret:string}};
type CloudflareConfig=BaseConfig & {cloudflare:{issuer:string;audience:string;read:string[];write:string[]}};

/** Application composition root. Hosting and remote client construction are external. */
export class PmcpApplication {
  readonly #endpoint:McpEndpoint;
  readonly #resource:URL;
  readonly #localDiscovery:boolean;
  readonly #pending=new Set<Promise<Response>>();
  #closed=false;
  #shutdown?:Promise<void>;
  static readonly #construction=Symbol("verified application");

  static async create(config:Config,signal?:AbortSignal):Promise<PmcpApplication>{
    // Validate configuration before touching the database. The instance stays
    // private until schema initialization has succeeded.
    const app=new PmcpApplication(config,PmcpApplication.#construction);
    await new KnowledgeSchema().initialize(config.database,signal);
    signal?.throwIfAborted();
    return app;
  }

  /** Worker construction has no network I/O; protected dispatch is gated by
   * read-only schema verification after admission and authentication. */
  static forWorker(config:Config|CloudflareConfig):PmcpApplication{
    const consumption=config.consumption??new DatabaseConsumptionBudget();
    const schemaDatabase=new BoundedKnowledgeDatabase(config.database,undefined,consumption);
    let verified=false,checking=false;
    return new PmcpApplication({...config,consumption},PmcpApplication.#construction,async signal=>{
      signal.throwIfAborted();
      if(verified)return true;
      if(checking)return false;
      checking=true;
      try{
        await new KnowledgeSchema().verifyExisting(schemaDatabase,signal);
        signal.throwIfAborted();
        verified=true;return true;
      }catch{return false;}
      finally{checking=false;}
    });
  }

  static async listen(config:Config,port:number,signal?:AbortSignal):Promise<{listener:NodeHttpListener;port:number}>{
    if(!Number.isSafeInteger(port)||port<0||port>65535)throw new Error("Invalid listener configuration.");
    const app=await PmcpApplication.create(config,signal);
    const listener=new NodeHttpListener(app,config.resource);
    try{
      signal?.throwIfAborted();
      const boundPort=await listener.listen(port);
      signal?.throwIfAborted();
      return {listener,port:boundPort};
    }catch(error){await listener.close();throw error;}
  }

  private constructor(config:Config|CloudflareConfig,construction:symbol,ready?:(signal:AbortSignal)=>Promise<boolean>){
    if(construction!==PmcpApplication.#construction)throw new Error("Use verified application startup.");
    if(typeof config.database?.transaction!=="function" || !Array.isArray(config.origins))throw new Error("Explicit application configuration required.");
    const resource=new URL(config.resource);
    if(resource.protocol!=="https:"||resource.pathname!=="/mcp"||resource.username||resource.password||resource.search||resource.hash)throw new Error("HTTPS MCP resource URL required.");
    this.#resource=resource;
    this.#localDiscovery=!("cloudflare" in config);
    const origins=config.origins.map(value=>{
      const url=new URL(value);
      if(url.protocol!=="https:"||value!==url.origin)throw new Error("Explicit HTTPS origins required.");
      return value;
    });
    const gate="cloudflare" in config?undefined:new OAuthGate({resourceServerUrl:resource,oauthMetadata:{issuer:config.issuer}},
      new OAuthTokenVerifier({issuer:config.issuer,resource:resource.href,jwksUri:config.jwksUri,
        introspection:new TokenIntrospection(config.introspection)}));
    const access="cloudflare" in config?new CloudflareAssertionVerifier({...config.cloudflare,
      permissions:new IdentityPermissions(config.cloudflare.read,config.cloudflare.write)}):undefined;
    const tools=new KnowledgeTools(config.database,config.consumption);
    this.#endpoint=new McpEndpoint({
      limiter:new RateLimiter(),concurrency:new ConcurrencyLimiter(),
      telemetry:new SecurityLog(),hosts:[resource.host],origins,
      authenticate:async(request,edgeAudience)=>{
        if(gate)return gate.authenticate(request);
        if(!access)throw new Error("Authentication unavailable.");
        try{
          return await access.verify(request.headers.get("cf-access-jwt-assertion")??"",edgeAudience);
        }catch(error){
          if(error instanceof OAuthError&&error.code===OAuthErrorCode.InvalidToken)
            return new Response("Access denied.",{status:401,headers:{"Cache-Control":"no-store"}});
          throw error;
        }
      },metadata:request=>gate?gate.metadata(request):undefined,
      handlersFor:identity=>tools.handlersFor(identity),ready
    });
  }

  async fetch(request:Request,trustedPeer:string,prepare?:(request:Request)=>Promise<Request|Response>,edgeAudience?:unknown):Promise<Response>{
    if(this.#closed)return new Response("Service unavailable.",{status:503,headers:{"Cache-Control":"no-store"}});
    const url=new URL(request.url);
    if(url.origin!==this.#resource.origin||(url.pathname!==this.#resource.pathname&&
      !(this.#localDiscovery&&url.pathname==="/.well-known/oauth-protected-resource/mcp"))){
      return new Response("Not found.",{status:404,headers:{"Cache-Control":"no-store"}});
    }
    const work=this.#endpoint.fetch(request,trustedPeer,prepare,edgeAudience);
    this.#pending.add(work);
    try{return await work;}
    finally{this.#pending.delete(work);}
  }

  close():Promise<void>{
    if(this.#shutdown)return this.#shutdown;
    this.#closed=true;
    this.#shutdown=(async()=>{
      while(this.#pending.size)await Promise.allSettled([...this.#pending]);
    })();
    return this.#shutdown;
  }
}
