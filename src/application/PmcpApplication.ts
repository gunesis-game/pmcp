import { readFileSync, mkdirSync, lstatSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { KnowledgeTools } from "../tools/KnowledgeTools.ts";
import { McpEndpoint } from "../transport/McpEndpoint.ts";
import { OAuthGate } from "../security/OAuthGate.ts";
import { OAuthTokenVerifier } from "../security/OAuthTokenVerifier.ts";
import { TokenIntrospection } from "../security/TokenIntrospection.ts";
import { SqliteRateLimitStore } from "../security/SqliteRateLimitStore.ts";
import { SqliteGuideDeliveryStore } from "../security/SqliteGuideDeliveryStore.ts";
import { SqliteTelemetryStore } from "../security/SqliteTelemetryStore.ts";
import { RateLimiter } from "../security/RateLimiter.ts";
import { ConcurrencyLimiter } from "../security/ConcurrencyLimiter.ts";
import { MemoryConcurrencyStore } from "../security/MemoryConcurrencyStore.ts";
import { GuideConsultation } from "../security/GuideConsultation.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";

type Config={
  database:KnowledgeDatabase;resource:string;issuer:string;jwksUri:string;
  introspection:{endpoint:string;clientId:string;clientSecret:string};
  dataDirectory:string;origins:string[];
};

/** Application composition root. Hosting and remote client construction are external. */
export class PmcpApplication {
  readonly #endpoint:McpEndpoint;
  readonly #rate:SqliteRateLimitStore;
  readonly #guide:SqliteGuideDeliveryStore;
  readonly #telemetry:SqliteTelemetryStore;
  readonly #resource:URL;
  #active=0;
  #closed=false;
  constructor(config:Config){
    if(typeof config.database?.transaction!=="function" || !config.dataDirectory || !Array.isArray(config.origins))throw new Error("Explicit application configuration required.");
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
    const guide=readFileSync(new URL("../../guides/write-guide.md",import.meta.url),"utf8");
    const version=createHash("sha256").update(guide,"utf8").digest("hex");
    const directory=resolve(config.dataDirectory);
    mkdirSync(directory,{recursive:true,mode:0o700});
    const stat=lstatSync(directory);
    if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw new Error("Private local security directory required.");
    const privateFile=(name:string)=>{
      const path=join(directory,name);
      try{
        const existing=lstatSync(path);
        if(!existing.isFile()||existing.isSymbolicLink()||(existing.mode&0o077)!==0)throw new Error("Private local security file required.");
      }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
      return path;
    };
    // Require a restrictive process umask before SQLite creates files.
    if((process.umask()&0o077)!==0o077)throw new Error("Process umask 077 required.");
    const security=privateFile("security.sqlite"),telemetryPath=privateFile("telemetry.sqlite");
    let rate:SqliteRateLimitStore|undefined,delivery:SqliteGuideDeliveryStore|undefined,telemetry:SqliteTelemetryStore|undefined;
    try{
      rate=new SqliteRateLimitStore(security);
      delivery=new SqliteGuideDeliveryStore(security);
      telemetry=new SqliteTelemetryStore(telemetryPath);
      this.#endpoint=new McpEndpoint({
        limiter:new RateLimiter(rate),concurrency:new ConcurrencyLimiter(new MemoryConcurrencyStore()),
        telemetry,hosts:[resource.host],origins,
        authenticate:request=>gate.authenticate(request),metadata:request=>gate.metadata(request),
        handlersFor:identity=>tools.handlersFor(identity),
        sessions:{policy:new GuideConsultation(delivery,guide,version),store:delivery}
      });
      this.#rate=rate;this.#guide=delivery;this.#telemetry=telemetry;
    }catch(error){
      for(const store of [telemetry,delivery,rate])try{store?.close();}catch{}
      throw error;
    }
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
    let failed=false;
    try{await this.#endpoint.close();}catch{failed=true;}
    for(const store of [this.#telemetry,this.#guide,this.#rate])try{store.close();}catch{failed=true;}
    if(failed)throw new Error("Local security storage shutdown failed.");
  }
}
