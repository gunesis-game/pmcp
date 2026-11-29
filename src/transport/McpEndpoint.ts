import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import type { McpRequestContext, McpHandlerRequestOptions } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import type { ToolBoundary } from "../tools/ToolBoundary.ts";

/** Official SDK adapter. The caller supplies an authorized, request-scoped boundary. */
export class McpEndpoint {
  readonly #handler;

  constructor(boundaryFor: (context: McpRequestContext) => ToolBoundary | Promise<ToolBoundary>) {
    this.#handler = createMcpHandler(async context => {
      const boundary = await boundaryFor(context);
      const server = new Server(
        { name: "pmcp", version: "0.1.0" },
        { capabilities: { tools: {} }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
      );
      // The SDK owns protocol handling. PMCP owns schema validation and Markdown errors.
      server.setRequestHandler("tools/list", () => boundary.listTools());
      server.setRequestHandler("tools/call", request =>
        boundary.callTool(request.params.name, request.params.arguments ?? {}));
      return server;
    }, { responseMode: "json" });
  }

  /** Mount only behind host/origin checks and authentication. */
  fetch(request: Request, options?: McpHandlerRequestOptions) {
    return this.#handler.fetch(request, options);
  }

  close() {
    return this.#handler.close();
  }
}
