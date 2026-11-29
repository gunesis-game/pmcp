import { Server, createMcpHandler, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";
import type { McpHandlerRequestOptions, McpRequestContext } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { ToolBoundary } from "../tools/ToolBoundary.ts";
import { IngressGate } from "../security/IngressGate.ts";
import { RateLimitFeedback } from "../security/RateLimitFeedback.ts";
import type { ConcurrencyLimiter } from "../security/ConcurrencyLimiter.ts";
import { ExecutionDeadline } from "../security/ExecutionDeadline.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";
import type { SqliteTelemetryStore } from "../security/SqliteTelemetryStore.ts";
import { McpSessionRegistry } from "./McpSessionRegistry.ts";
import type { GuideConsultation } from "../security/GuideConsultation.ts";
import type { GuideDeliveryStore } from "../security/GuideDeliveryStore.ts";

type Identity = { principal: string; credentialId?: string; scopes: readonly string[]; authInfo?: McpHandlerRequestOptions["authInfo"] };
type Handlers = ConstructorParameters<typeof ToolBoundary>[0];

/** The host supplies verified network identity and an authentication implementation, not client headers. */
export class McpEndpoint {
  readonly #limiter: RateLimiter;
  readonly #deadline: ExecutionDeadline;
  readonly #telemetry?: SqliteTelemetryStore;
  readonly #ingress: IngressGate;
  readonly #concurrency: ConcurrencyLimiter;
  readonly #feedback = new RateLimitFeedback();
  readonly #authenticate: (request: Request) => Promise<Identity | Response | undefined>;
  readonly #handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
  readonly #metadata: (request: Request) => Response | undefined;
  readonly #sessions?: McpSessionRegistry;
  readonly #hosts: string[];
  readonly #origins: string[];

  constructor(config: {
    limiter: RateLimiter;
    telemetry?: SqliteTelemetryStore;
    executionDeadlineMs?: number;
    concurrency: ConcurrencyLimiter;
    authenticate: (request: Request) => Promise<Identity | Response | undefined>;
    handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
    metadata: (request: Request) => Response | undefined;
    hosts: string[];
    origins: string[];
    sessions?: { policy: GuideConsultation; store: GuideDeliveryStore; capacity?: number; ttlMs?: number; clock?: () => number };
  }) {
    if (!config.limiter || !config.concurrency || typeof config.authenticate !== "function" ||
        typeof config.metadata !== "function" || typeof config.handlersFor !== "function" || !config.hosts?.length ||
        !Array.isArray(config.origins)) throw new Error("Explicit security configuration is required.");
    this.#limiter = config.limiter;
    this.#deadline = new ExecutionDeadline(config.executionDeadlineMs);
    this.#telemetry = config.telemetry;
    this.#concurrency = config.concurrency;
    this.#ingress = new IngressGate(config.limiter);
    this.#authenticate = config.authenticate;
    this.#metadata = config.metadata;
    this.#handlersFor = config.handlersFor;
    this.#hosts = [...config.hosts];
    this.#origins = [...config.origins];
    if (config.sessions) this.#sessions = new McpSessionRegistry({ ...config.sessions, limiter: config.limiter, handlers: config.handlersFor, telemetry: config.telemetry, deadline: this.#deadline });
  }

  async close(){await this.#sessions?.close();}

  async fetch(request: Request, trustedPeer: string): Promise<Response> {
    const limited = await this.#ingress.check(trustedPeer);
    if (limited) {
      this.#telemetry?.record(limited.status === 429 ? "ingress_limited" : "protection_unavailable");
      return limited;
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
      return this.#feedback.response(1);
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
    try {
      identity = await this.#authenticate(request);
    } catch {
      this.#telemetry?.record("authentication_unavailable");
      return new Response("# Error: UNAVAILABLE\n\nProblem: Authentication unavailable.\n", {
        status: 503, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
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
    if (this.#sessions) return this.#sessions.fetch(request, verified);
    const pending = new Set<Promise<unknown>>();
    const handler = createMcpHandler(async context => {
      // This SDK handler is stateless; do not infer a verified session from a request header.
      // ToolBoundary refuses write tools until a verified consultation scope is supplied.
      const boundary = new ToolBoundary(await this.#handlersFor(verified, context),
        { limiter: this.#limiter, principal: verified.principal, scopes: verified.scopes }, undefined, this.#telemetry, this.#deadline);
      const server = new Server(
        { name: "pmcp", version: "0.1.0" },
        { capabilities: { tools: {} }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
      );
      server.setRequestHandler("tools/list", () => boundary.listTools());
      server.setRequestHandler("tools/call", request => {
        const work = boundary.callTool(request.params.name, request.params.arguments ?? {}, context.requestInfo?.signal);
        pending.add(work);
        void work.then(() => pending.delete(work), () => pending.delete(work));
        return work;
      });
      return server;
    }, { responseMode: "json", maxRequestBodySize: 262144 });
    try {
      const response = await handler.fetch(request, { authInfo: verified.authInfo });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      // The SDK's 2025 fallback returns SSE before the tool finishes, even
      // with responseMode=json. Drain finite responses before releasing slots.
      const body = response.body === null ? null : await response.arrayBuffer();
      return new Response(body, { status: response.status, headers });
    } finally {
      // Client disconnect can close the stream before a handler settles.
      // Never release admission while an already-dispatched operation runs.
      try{await handler.close();}finally{while (pending.size) await Promise.allSettled([...pending]);}
    }
  }
}
