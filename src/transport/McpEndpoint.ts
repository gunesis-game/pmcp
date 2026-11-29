import { Server, createMcpHandler, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";
import type { McpHandlerRequestOptions, McpRequestContext } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { ToolBoundary } from "../tools/ToolBoundary.ts";
import { IngressGate } from "../security/IngressGate.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";

type Identity = { principal: string; authInfo?: McpHandlerRequestOptions["authInfo"] };
type Handlers = ConstructorParameters<typeof ToolBoundary>[0];

/** The host supplies verified network identity and an authentication implementation, not client headers. */
export class McpEndpoint {
  readonly #limiter: RateLimiter;
  readonly #ingress: IngressGate;
  readonly #authenticate: (request: Request) => Promise<Identity | undefined>;
  readonly #handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
  readonly #hosts: string[];
  readonly #origins: string[];

  constructor(config: {
    limiter: RateLimiter;
    authenticate: (request: Request) => Promise<Identity | undefined>;
    handlersFor: (identity: Identity, context: McpRequestContext) => Handlers | Promise<Handlers>;
    hosts: string[];
    origins: string[];
  }) {
    if (!config.limiter || typeof config.authenticate !== "function" ||
        typeof config.handlersFor !== "function" || !config.hosts?.length ||
        !Array.isArray(config.origins)) throw new Error("Explicit security configuration is required.");
    this.#limiter = config.limiter;
    this.#ingress = new IngressGate(config.limiter);
    this.#authenticate = config.authenticate;
    this.#handlersFor = config.handlersFor;
    this.#hosts = [...config.hosts];
    this.#origins = [...config.origins];
  }

  async fetch(request: Request, trustedPeer: string): Promise<Response> {
    const limited = await this.#ingress.check(trustedPeer);
    if (limited) return limited;
    const rejected = hostHeaderValidationResponse(request, this.#hosts) ??
      originValidationResponse(request, this.#origins);
    if (rejected) return rejected;
    let identity: Identity | undefined;
    try {
      identity = await this.#authenticate(request);
    } catch {
      return new Response("# Error: UNAVAILABLE\n\nProblem: Authentication unavailable.\n", {
        status: 503, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    if (!identity || typeof identity.principal !== "string" || !identity.principal.length ||
        identity.principal.length > 256) {
      return new Response("# Error: FORBIDDEN\n\nProblem: Authentication required.\n", {
        status: 401, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" }
      });
    }
    const verified = identity;
    const handler = createMcpHandler(async context => {
      const boundary = new ToolBoundary(await this.#handlersFor(verified, context),
        { limiter: this.#limiter, principal: verified.principal });
      const server = new Server(
        { name: "pmcp", version: "0.1.0" },
        { capabilities: { tools: {} }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
      );
      server.setRequestHandler("tools/list", () => boundary.listTools());
      server.setRequestHandler("tools/call", request =>
        boundary.callTool(request.params.name, request.params.arguments ?? {}));
      return server;
    }, { responseMode: "json", maxRequestBodySize: 262144 });
    try {
      return await handler.fetch(request, { authInfo: verified.authInfo });
    } finally {
      await handler.close();
    }
  }
}
