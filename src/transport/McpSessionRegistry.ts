import { Server, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import type { McpHandlerRequestOptions, McpRequestContext } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { ToolBoundary } from "../tools/ToolBoundary.ts";
import { ToolCatalog } from "../tools/ToolCatalog.ts";
import type { GuideConsultation } from "../security/GuideConsultation.ts";
import type { GuideDeliveryStore, GuideScope } from "../security/GuideDeliveryStore.ts";
import type { ExecutionDeadline } from "../security/ExecutionDeadline.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";
import type { SqliteTelemetryStore } from "../security/SqliteTelemetryStore.ts";

type Identity = { principal: string; credentialId?: string; scopes: readonly string[]; authInfo?: McpHandlerRequestOptions["authInfo"] };
type Factory = (identity: Identity, context: McpRequestContext) => ConstructorParameters<typeof ToolBoundary>[0] | Promise<ConstructorParameters<typeof ToolBoundary>[0]>;
type Session = {
  scope: GuideScope;
  transport: WebStandardStreamableHTTPServerTransport;
  expires: number;
  pending: Set<Promise<unknown>>;
  active?: { identity: Identity; request: Request };
};

/** Bounded, process-local SDK 2025 Streamable HTTP sessions. No protocol parser. */
export class McpSessionRegistry {
  readonly #sessions = new Map<string, Session>();
  readonly #limiter: RateLimiter;
  readonly #deadline?: ExecutionDeadline;
  readonly #telemetry?: SqliteTelemetryStore;
  readonly #handlers: Factory;
  readonly #policy: GuideConsultation;
  readonly #store: GuideDeliveryStore;
  readonly #capacity: number;
  readonly #ttl: number;
  readonly #clock: () => number;

  constructor(config: { limiter: RateLimiter; handlers: Factory; policy: GuideConsultation; store: GuideDeliveryStore;
    capacity?: number; ttlMs?: number; clock?: () => number; telemetry?: SqliteTelemetryStore; deadline?: ExecutionDeadline }) {
    this.#capacity = config.capacity ?? 256;
    this.#ttl = config.ttlMs ?? 900000;
    if (!config.limiter || !config.policy || !config.store || typeof config.handlers !== "function" ||
        !Number.isSafeInteger(this.#capacity) || this.#capacity < 1 || this.#capacity > 10000 ||
        !Number.isSafeInteger(this.#ttl) || this.#ttl < 1 || this.#ttl > 86400000) throw new Error("Invalid MCP session configuration.");
    this.#limiter = config.limiter;
    this.#deadline = config.deadline;
    this.#telemetry = config.telemetry;
    this.#handlers = config.handlers;
    this.#policy = config.policy;
    this.#store = config.store;
    this.#clock = config.clock ?? Date.now;
  }

  async fetch(request: Request, identity: Identity): Promise<Response> {
    try {
      if (typeof identity.credentialId !== "string" || !identity.credentialId.length || identity.credentialId.length > 256) {
        return this.#error(503, "Verified credential identity unavailable.");
      }
      const now = this.#clock();
      for (const [id, session] of this.#sessions) {
        if (!session.active && session.expires <= now) await this.#remove(id, session);
      }
      const id = request.headers.get("mcp-session-id");
      if (request.method === "GET") return new Response(null, { status: 405, headers: { Allow: "POST, DELETE", "Cache-Control": "no-store" } });
      if (id !== null) {
        const session = this.#sessions.get(id);
        if (!session || session.expires <= now || session.scope.principal !== identity.principal ||
            session.scope.credentialId !== identity.credentialId) return this.#error(404, "Session not found.");
        if (session.active) return this.#error(429, "Session already has an active request.");
        return this.#serve(session, request, identity);
      }
      if (request.method !== "POST") return this.#error(400, "Session required.");
      if (this.#sessions.size >= this.#capacity) return this.#error(429, "Session capacity reached.");
      const sessionId = crypto.randomUUID();
      const scope: GuideScope = { transport: "mcp", principal: identity.principal, credentialId: identity.credentialId, sessionId };
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => sessionId, enableJsonResponse: true, maxRequestBodySize: 262144, keepAliveMs: 0
      });
      const session: Session = { scope, transport, expires: now + this.#ttl, pending:new Set(), active: { identity, request } };
      this.#sessions.set(sessionId, session);
      try {
        const server = new Server({ name: "pmcp", version: "0.1.0" },
          { capabilities: { tools: {} }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
        server.setRequestHandler("tools/list", () => ({ tools: new ToolCatalog().list() }));
        server.setRequestHandler("tools/call", call => {
          const work=(async()=>{
          const active = session.active;
          if (!active || transport.sessionId !== sessionId) return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n" }], isError: true };
          const boundary = new ToolBoundary(await this.#handlers(active.identity, {
            era: "legacy", authInfo: active.identity.authInfo, requestInfo: active.request
          }), { limiter: this.#limiter, principal: active.identity.principal, scopes: active.identity.scopes },
          { policy: this.#policy, scope }, this.#telemetry, this.#deadline);
          return boundary.callTool(call.params.name, call.params.arguments ?? {}, active.request.signal);
          })();
          session.pending.add(work);
          void work.then(()=>session.pending.delete(work),()=>session.pending.delete(work));
          return work;
        });
        await server.connect(transport);
        const response = await this.#serve(session, request, identity);
        if (transport.sessionId !== sessionId || response.status !== 200) await this.#remove(sessionId, session);
        return response;
      } catch (error) {
        await this.#remove(sessionId, session);
        throw error;
      }
    } catch {
      return this.#error(503, "Session protection unavailable.");
    }
  }

  async #serve(session: Session, request: Request, identity: Identity): Promise<Response> {
    session.active = { identity, request };
    try {
      const response = await session.transport.handleRequest(request, { authInfo: identity.authInfo });
      if (request.method === "DELETE" && response.ok) await this.#remove(session.scope.sessionId!, session);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, headers });
    } finally {
      while(session.pending.size)await Promise.allSettled([...session.pending]);
      session.active = undefined;
    }
  }

  async close(){
    if([...this.#sessions.values()].some(session=>session.active||session.pending.size))throw new Error("Active sessions must settle before shutdown.");
    for(const [id,session] of this.#sessions)await this.#remove(id,session);
  }

  async #remove(id: string, session: Session) {
    this.#sessions.delete(id);
    try { await session.transport.close(); }
    finally { await this.#store.invalidateSession(session.scope); }
  }

  #error(status: number, problem: string) {
    this.#telemetry?.record(status === 429 ? "session_limited" : status >= 500 ? "session_unavailable" : "session_denied");
    return new Response(problem, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8",
      ...(status === 429 ? { "Retry-After": "1" } : {}) } });
  }
}
