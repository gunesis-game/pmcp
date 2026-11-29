import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import { ExecutionDeadline } from "../security/ExecutionDeadline.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";
import type { SecurityLog } from "../security/SecurityLog.ts";
import { RateLimitFeedback } from "../security/RateLimitFeedback.ts";
import { ToolCatalog } from "./ToolCatalog.ts";
import { RequestValidator } from "./RequestValidator.ts";
import { RequestFeedback } from "./RequestFeedback.ts";

type HandlerResult = { readonly markdown: string; readonly isError?: boolean; readonly failureCode?: KnowledgeFailure["code"] };
type Handler = (args: unknown, signal: AbortSignal) => HandlerResult | Promise<HandlerResult>;

/** Transport-neutral MCP tool list/call boundary. Handlers are supplied by the application. */
export class ToolBoundary {
  static readonly #catalog = new ToolCatalog();
  static readonly #validator = new RequestValidator(ToolBoundary.#catalog);
  static readonly #feedback = new RequestFeedback();
  readonly #handlers: ReadonlyMap<string, Handler>;

  readonly #quota;
  readonly #deadline: ExecutionDeadline;
  readonly #telemetry?: SecurityLog;


  constructor(handlers: ReadonlyMap<string, Handler>, quota: { limiter: RateLimiter; principal: string; scopes: readonly string[] }, telemetry?: SecurityLog, deadline = new ExecutionDeadline()) {
    if (!quota?.limiter || !quota.principal || !Array.isArray(quota.scopes)) throw new Error("Authenticated operation quota is required.");
    this.#telemetry = telemetry;
    this.#deadline = deadline;
    this.#quota = { ...quota, scopes: [...quota.scopes] };
    this.#handlers = new Map(handlers);
  }

  listTools() {
    return { tools: ToolBoundary.#catalog.list() };
  }

  async callTool(name: string, args: unknown = {}, parent?: AbortSignal) {
    try {
      return await this.#deadline.run(signal => this.#call(name, args, signal), parent);
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        this.#telemetry?.record("execution_timeout", name);
        return this.#result({ markdown: "# Error: UNAVAILABLE\n\nProblem: Execution deadline exceeded. Check current knowledge before retrying a write.\n", isError: true });
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        this.#telemetry?.record("execution_cancelled",name);
        return this.#result({ markdown: "# Error: UNAVAILABLE\n\nProblem: Execution cancelled. Check current knowledge before retrying a write.\n", isError: true });
      }
      this.#telemetry?.record("handler_unavailable", name);
      return this.#result({ markdown: "# Error: UNAVAILABLE\n\nProblem: Operation unavailable.\n", isError: true });
    }
  }

  async #call(name: string, args: unknown, signal: AbortSignal) {
    {
      try {
        const decision = await this.#quota.limiter.operation(this.#quota.principal, name);
        if (!decision.allowed) {
          this.#telemetry?.record("operation_limited", name);
          return this.#error(RateLimitFeedback.markdown(decision.retryAfterSeconds));
        }
      } catch {
        this.#telemetry?.record("protection_unavailable", name);
        return this.#error("# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n");
      }
    }
    signal.throwIfAborted();
    const tool = ToolBoundary.#catalog.get(name);
    if (tool) {
      const required = name.startsWith("write_") ? "pmcp:write" : "pmcp:read";
      if (!this.#quota.scopes.includes(required)) {
        this.#telemetry?.record("permission_denied", name);
        return this.#error("# Error: FORBIDDEN\n\nProblem: Insufficient permission for this operation.\n");
      }
    }
    const result = ToolBoundary.#validator.validate(name, args);
    if (!result.valid) {
      this.#telemetry?.record("request_invalid", name);
      return this.#error(ToolBoundary.#feedback.format(name, result.errors, result.unknownTool));
    }
    signal.throwIfAborted();
    const handler = this.#handlers.get(name);
    if (!handler) {
      this.#telemetry?.record("handler_unavailable", name);
      return this.#error("# Error: UNAVAILABLE\n\nProblem: This operation is not implemented.\n");
    }
    let response:HandlerResult;
    try{response=await handler(args,signal);}
    catch(error){
      if(!(error instanceof KnowledgeFailure))throw error;
      response={markdown:"# Error: "+error.code+"\n\nProblem: "+error.problem+"\n",isError:true,failureCode:error.code};
    }
    // Only trusted internal classifications, never parse or log returned Markdown.
    if(response.isError){
      switch(response.failureCode){
        case "RESOURCE_LIMIT":this.#telemetry?.record("resource_limited",name);break;
        case "RESPONSE_LIMIT":this.#telemetry?.record("response_limited",name);break;
        case "UNAVAILABLE":this.#telemetry?.record("handler_unavailable",name);break;
        case "VALIDATION_FAILED":this.#telemetry?.record("knowledge_validation_denied",name);break;
        case "INVALID_REQUEST":this.#telemetry?.record("request_invalid",name);break;
        case "FORBIDDEN":this.#telemetry?.record("permission_denied",name);break;
      }
    }
    return this.#result(response,name);
  }

  #error(markdown:string) {
    return this.#result({markdown,isError:true});
  }

  #result(response: HandlerResult,name?:string) {
    if(new TextEncoder().encode(response.markdown).length>65536){
      this.#telemetry?.record("response_limited",name);
      return {content:[{type:"text",text:"# Error: RESOURCE_LIMIT\n\nProblem: Response exceeds server budget. Check current knowledge before retrying a write.\n"}],isError:true};
    }
    return { content: [{ type: "text", text: response.markdown }], ...(response.isError ? { isError: true } : {}) };
  }
}
