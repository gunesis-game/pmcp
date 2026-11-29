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
  readonly #authenticate: (request: Request) => Promise<Identity | Response | undefined>;
  readonly #handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
  readonly #metadata: (request: Request) => Response | undefined;
  readonly #hosts: string[];
  readonly #origins: string[];

  constructor(config: {
    limiter: RateLimiter;
    telemetry?: SecurityLog;
    executionDeadlineMs?: number;
    concurrency: ConcurrencyLimiter;
    authenticate: (request: Request) => Promise<Identity | Response | undefined>;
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
    this.#handlersFor = config.handlersFor;
    this.#hosts = [...config.hosts];
    this.#origins = [...config.origins];
  }

  async fetch(request: Request, trustedPeer: string): Promise<Response> {
    try{
      const decision=await this.#limiter.ingress(trustedPeer);
      if(!decision.allowed){this.#telemetry?.record("ingress_limited");return RateLimitFeedback.response(decision.retryAfterSeconds);}
    }catch{
      this.#telemetry?.record("protection_unavailable");
      return new Response("# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n",{status:503,headers:{"Content-Type":"text/markdown; charset=utf-8","Cache-Control":"no-store"}});
    }
    return this.#withSlot(() => this.#concurrency.ingress(), () => this.#authenticated(request));
  }

  async #withSlot(acquire: () => Promise<(() => Promise<void>) | undefined>, work: () => Promise<Response>) {
    let release;
    try {
      release = await acquire();
    } catch {
      this.#telemetry?.record("protection_unavailable");
      return new Response("# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n", {
        status: 503, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }
      });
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

  async #authenticated(request: Request): Promise<Response> {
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
      identity = await this.#authenticate(request);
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
    return this.#withSlot(() => this.#concurrency.principal(verified.principal), () => this.#serve(request, verified));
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
      const limit=262144;
      if(request.headers.has("content-encoding")&&request.headers.get("content-encoding")!=="identity")
        return failure(415,-32600,"Unsupported request encoding");
      const declared=request.headers.get("content-length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))
        return failure(413,-32600,"Request body exceeds limit");
      const chunks:Uint8Array[]=[];
      let size=0;
      const reader=request.body?.getReader();
      try{
        if(reader){
          try{
            while(true){
              request.signal.throwIfAborted();
              const {done,value}=await reader.read();
              request.signal.throwIfAborted();
              if(done)break;
              size+=value.byteLength;
              if(size>limit)return failure(413,-32600,"Request body exceeds limit");
              chunks.push(value);
            }
          }finally{try{await reader.cancel();}finally{reader.releaseLock();}}
        }
        const body=Buffer.concat(chunks,size);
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
        { name: "pmcp", version: "0.1.0" },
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
    }, { responseMode: "json", maxRequestBodySize: 262144 });
    try {
      const response = await handler.fetch(request, { authInfo: verified.authInfo });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      // The SDK's 2025 fallback returns SSE before the tool finishes, even
      // with responseMode=json. Drain finite responses before releasing slots.
      const reader=response.body?.getReader();
      const chunks:Uint8Array[]=[];
      let size=0;
      if(reader){
        try{
          while(true){
            const {done,value}=await reader.read();
            if(done)break;
            size+=value.byteLength;
            if(size>1048576){this.#telemetry?.record("response_limited");return new Response("# Error: UNAVAILABLE\n\nProblem: Response exceeds transport budget. Check current knowledge before retrying a write.\n",{status:503,headers:{"Cache-Control":"no-store","Content-Type":"text/markdown; charset=utf-8"}});}
            chunks.push(value);
          }
        }finally{await reader.cancel();reader.releaseLock();}
      }
      const body=reader?Buffer.concat(chunks,size):null;
      return new Response(body, { status: response.status, headers });
    } finally {
      // Client disconnect can close the stream before a handler settles.
      // Never release admission while an already-dispatched operation runs.
      try{await handler.close();}finally{while (pending.size) await Promise.allSettled([...pending]);}
    }
  }
}
