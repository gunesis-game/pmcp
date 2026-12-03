import packageMetadata from "../../package.json" with { type: "json" };
import { TransportLimits } from "./TransportLimits.ts";
import { BoundedResponse } from "../security/BoundedResponse.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import { Server, createMcpHandler, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";
import type { McpHandlerRequestOptions, McpRequestContext } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { ToolBoundary } from "../tools/ToolBoundary.ts";
import { RateLimitFeedback } from "../security/RateLimitFeedback.ts";
import type { ConcurrencyLimiter } from "../security/ConcurrencyLimiter.ts";
import { ExecutionDeadline } from "../security/ExecutionDeadline.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";
import type { SecurityLog } from "../security/SecurityLog.ts";

type Identity = { principal: string; scopes: readonly string[]; authInfo?: McpHandlerRequestOptions["authInfo"] };
type Handlers = ConstructorParameters<typeof ToolBoundary>[0];

/** The host supplies verified network identity and an authentication implementation, not client headers. */
export class McpEndpoint {
  readonly #limiter: RateLimiter;
  readonly #deadline: ExecutionDeadline;
  readonly #telemetry?: SecurityLog;
  readonly #concurrency: ConcurrencyLimiter;
  readonly #authenticate: (request: Request, edgeAudience?:unknown) => Promise<Identity | Response | undefined>;
  readonly #handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
  readonly #ready?: (signal:AbortSignal)=>Promise<boolean>;
  readonly #metadata: (request: Request) => Response | undefined;
  readonly #hosts: string[];
  readonly #origins: string[];

  constructor(config: {
    limiter: RateLimiter;
    telemetry?: SecurityLog;
    executionDeadlineMs?: number;
    ready?: (signal:AbortSignal)=>Promise<boolean>;
    concurrency: ConcurrencyLimiter;
    authenticate: (request: Request, edgeAudience?:unknown) => Promise<Identity | Response | undefined>;
    handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
    metadata: (request: Request) => Response | undefined;
    hosts: string[];
    origins: string[];
  }) {
    if (!config.limiter || !config.concurrency || typeof config.authenticate !== "function" ||
        typeof config.metadata !== "function" || typeof config.handlersFor !== "function" || !config.hosts?.length ||
        !Array.isArray(config.origins)) throw new Error("Explicit security configuration is required.");
    this.#limiter = config.limiter;
    this.#deadline = new ExecutionDeadline(config.executionDeadlineMs);
    this.#telemetry = config.telemetry;
    this.#concurrency = config.concurrency;
    this.#authenticate = config.authenticate;
    this.#metadata = config.metadata;
    this.#ready = config.ready;
    this.#handlersFor = config.handlersFor;
    this.#hosts = [...config.hosts];
    this.#origins = [...config.origins];
  }

  async fetch(request: Request, trustedPeer: string, prepare?: (request: Request) => Promise<Request | Response>,edgeAudience?:unknown): Promise<Response> {
    try{
      const decision=await this.#limiter.ingress(trustedPeer);
      if(!decision.allowed){this.#telemetry?.record("ingress_limited");return RateLimitFeedback.response(decision.retryAfterSeconds);}
    }catch{
      return this.#protectionUnavailable();
    }
    return this.#withSlot(() => this.#concurrency.ingress(), async () => {
      if(prepare){
        const prepared=await prepare(request);
        if(prepared instanceof Response)return prepared;
        request=prepared;
      }
      return this.#authenticated(request,edgeAudience);
    });
  }

  #protectionUnavailable():Response {
    this.#telemetry?.record("protection_unavailable");
    return new Response(RateLimitFeedback.unavailableMarkdown(),{status:503,headers:{"Content-Type":"text/markdown; charset=utf-8","Cache-Control":"no-store"}});
  }

  async #withSlot(acquire: () => Promise<(() => Promise<void>) | undefined>, work: () => Promise<Response>) {
    let release;
    try {
      release = await acquire();
    } catch {
      return this.#protectionUnavailable();
    }
    if (!release) {
      this.#telemetry?.record("concurrency_limited");
      return RateLimitFeedback.response(1);
    }
    try {
      return await work();
    } finally {
      await release();
    }
  }

  async #authenticated(request: Request,edgeAudience?:unknown): Promise<Response> {
    const hostRejected = hostHeaderValidationResponse(request, this.#hosts);
    if (hostRejected) { this.#telemetry?.record("host_denied"); return hostRejected; }
    const metadata = this.#metadata(request);
    if (metadata) return metadata;
    const rejected = originValidationResponse(request, this.#origins);
    if (rejected) { this.#telemetry?.record("origin_denied"); return rejected; }
    let identity: Identity | Response | undefined;
    let releaseAuthentication;
    try {
      releaseAuthentication=await this.#concurrency.authentication();
      if(!releaseAuthentication){
        this.#telemetry?.record("concurrency_limited");
        return RateLimitFeedback.response(1);
      }
      if(request.signal.aborted)return new Response("Request cancelled.",{status:503,headers:{"Cache-Control":"no-store"}});
      identity = await this.#authenticate(request,edgeAudience);
    } catch {
      this.#telemetry?.record("authentication_unavailable");
      return new Response("# Error: UNAVAILABLE\n\nProblem: Authentication unavailable.\n", {
        status: 503, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }
      });
    } finally {
      await releaseAuthentication?.();
    }
    if(request.signal.aborted)return new Response("Request cancelled.",{status:503,headers:{"Cache-Control":"no-store"}});
    if (identity instanceof Response) {
      this.#telemetry?.record(identity.status >= 500 ? "authentication_unavailable" : "authentication_denied");
      return identity;
    }
    if (!identity || !Array.isArray(identity.scopes) || typeof identity.principal !== "string" || !identity.principal.length ||
        identity.principal.length > 256) {
      this.#telemetry?.record("authentication_denied");
      return new Response("# Error: FORBIDDEN\n\nProblem: Authentication required.\n", {
        status: 401, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" }
      });
    }
    const verified = identity;
    return this.#withSlot(() => this.#concurrency.principal(verified.principal), async () => {
      if(this.#ready){
        try{if(!await this.#ready(request.signal))return this.#protectionUnavailable();}
        catch{return this.#protectionUnavailable();}
      }
      return this.#serve(request,verified);
    });
  }

  async #serve(request: Request, verified: Identity): Promise<Response> {
    // Validate the original bytes before the SDK's JSON parser can discard
    // duplicate object keys. Do not reinterpret protocol methods or arguments.
    if(request.method==="POST"){
      const failure=(status:number,code:number,message:string)=>{
        this.#telemetry?.record(status===413?"resource_limited":"request_invalid");
        return Response.json({jsonrpc:"2.0",id:null,error:{code,message}},
          {status,headers:{"Cache-Control":"no-store"}});
      };
      const limit=TransportLimits.requestBytes;
      if(request.headers.has("content-encoding")&&request.headers.get("content-encoding")!=="identity")
        return failure(415,-32600,"Unsupported request encoding");
      const declared=request.headers.get("content-length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))
        return failure(413,-32600,"Request body exceeds limit");
      try{
        const body=request.body?await BoundedResponse.bytes(request.body,limit,request.signal):Buffer.alloc(0);
        if(body===undefined)return failure(413,-32600,"Request body exceeds limit");
        const decoded=new StrictJson().decode(new TextDecoder("utf-8",{fatal:true}).decode(body),limit);
        // PMCP supports individual stateless MCP requests, not JSON-RPC batches.
        if(Array.isArray(decoded))return failure(400,-32600,"JSON-RPC batches are unsupported");
        request=new Request(request.url,{method:request.method,headers:request.headers,body,signal:request.signal});
      }catch{
        return failure(400,-32700,"Invalid or ambiguous JSON request");
      }
    }
    const pending = new Set<Promise<unknown>>();
    const handler = createMcpHandler(async context => {
      const boundary = new ToolBoundary(await this.#handlersFor(verified, context),
        { limiter: this.#limiter, principal: verified.principal, scopes: verified.scopes }, this.#telemetry, this.#deadline);
      const mcpServer = new Server(
        { name: "pmcp", version: packageMetadata.version },
        { capabilities: { tools: {} }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
      );
      mcpServer.setRequestHandler("tools/list", () => boundary.listTools());
      mcpServer.setRequestHandler("tools/call", call => {
        const work = boundary.callTool(call.params.name, call.params.arguments ?? {}, request.signal);
        pending.add(work);
        void work.then(() => pending.delete(work), () => pending.delete(work));
        return work;
      });
      return mcpServer;
    }, { responseMode: "json", maxRequestBodySize: TransportLimits.requestBytes });
    try {
      const response = await handler.fetch(request, { authInfo: verified.authInfo });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      // The SDK's 2025 fallback returns SSE before the tool finishes, even
      // with responseMode=json. Drain finite responses before releasing slots.
      const body=response.body?await BoundedResponse.bytes(response.body,TransportLimits.responseBytes):null;
      if(body===undefined){this.#telemetry?.record("response_limited");return new Response("# Error: UNAVAILABLE\n\nProblem: Response exceeds transport budget. Check current knowledge before retrying a write.\n",{status:503,headers:{"Cache-Control":"no-store","Content-Type":"text/markdown; charset=utf-8"}});}
      return new Response(body, { status: response.status, headers });
    } finally {
      // Client disconnect can close the stream before a handler settles.
      // Never release admission while an already-dispatched operation runs.
      try{await handler.close();}finally{while (pending.size) await Promise.allSettled([...pending]);}
    }
  }
}
