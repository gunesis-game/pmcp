import { KnowledgeTools } from "../tools/KnowledgeTools.ts";
import { McpEndpoint } from "../transport/McpEndpoint.ts";
import { OAuthGate } from "../security/OAuthGate.ts";
import { OAuthTokenVerifier } from "../security/OAuthTokenVerifier.ts";
import { TokenIntrospection } from "../security/TokenIntrospection.ts";
import { SecurityLog } from "../security/SecurityLog.ts";
import { RateLimiter } from "../security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../security/ConcurrencyLimiter.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";

type Config={
  database:KnowledgeDatabase;resource:string;issuer:string;jwksUri:string;
  introspection:{endpoint:string;clientId:string;clientSecret:string};
  origins:string[];
};

/** Application composition root. Hosting and remote client construction are external. */
export class PmcpApplication {
  readonly #endpoint:McpEndpoint;
  readonly #resource:URL;
  #active=0;
  #closed=false;
  constructor(config:Config){
    if(typeof config.database?.transaction!=="function" || !Array.isArray(config.origins))throw new Error("Explicit application configuration required.");
    const resource=new URL(config.resource);
    if(resource.protocol!=="https:"||resource.pathname!=="/mcp"||resource.username||resource.password||resource.search||resource.hash)throw new Error("HTTPS MCP resource URL required.");
    this.#resource=resource;
    const origins=config.origins.map(value=>{
      const url=new URL(value);
      if(url.protocol!=="https:"||value!==url.origin)throw new Error("Explicit HTTPS origins required.");
      return value;
    });
    const verifier=new OAuthTokenVerifier({issuer:config.issuer,resource:resource.href,jwksUri:config.jwksUri,
      introspection:new TokenIntrospection(config.introspection)});
    const gate=new OAuthGate({resourceServerUrl:resource,oauthMetadata:{issuer:config.issuer}},verifier);
    const tools=new KnowledgeTools(config.database);
    this.#endpoint=new McpEndpoint({
      limiter:new RateLimiter(),concurrency:new ConcurrencyLimiter(),
      telemetry:new SecurityLog(),hosts:[resource.host],origins,
      authenticate:request=>gate.authenticate(request),metadata:request=>gate.metadata(request),
      handlersFor:identity=>tools.handlersFor(identity)
    });
  }

  async fetch(request:Request,trustedPeer:string):Promise<Response>{
    if(this.#closed)return new Response("Service unavailable.",{status:503,headers:{"Cache-Control":"no-store"}});
    const url=new URL(request.url);
    if(url.origin!==this.#resource.origin||![this.#resource.pathname,"/.well-known/oauth-protected-resource/mcp"].includes(url.pathname)){
      return new Response("Not found.",{status:404,headers:{"Cache-Control":"no-store"}});
    }
    this.#active++;
    try{return await this.#endpoint.fetch(request,trustedPeer);}
    finally{this.#active--;}
  }

  async close(){
    if(this.#active)throw new Error("Active requests must settle before shutdown.");
    if(this.#closed)return;
    this.#closed=true;
  }
}
