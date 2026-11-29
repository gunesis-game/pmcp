import { ExecutionDeadline } from "../security/ExecutionDeadline.ts";
import type { RateLimiter } from "../security/RateLimiter.ts";
import type { SqliteTelemetryStore } from "../security/SqliteTelemetryStore.ts";
import type { GuideConsultation } from "../security/GuideConsultation.ts";
import type { GuideScope } from "../security/GuideDeliveryStore.ts";
import { RateLimitFeedback } from "../security/RateLimitFeedback.ts";
import { ToolCatalog } from "./ToolCatalog.ts";
import { RequestValidator } from "./RequestValidator.ts";
import { RequestFeedback } from "./RequestFeedback.ts";

type HandlerResult = { readonly markdown: string; readonly isError?: boolean };
type Handler = (args: unknown, signal: AbortSignal) => HandlerResult | Promise<HandlerResult>;
type Consultation = Readonly<{ policy: GuideConsultation; scope: GuideScope }>;

/** Transport-neutral MCP tool list/call boundary. Handlers are supplied by the application. */
export class ToolBoundary {
  static readonly #catalog = new ToolCatalog();
  static readonly #validator = new RequestValidator(ToolBoundary.#catalog);
  readonly #feedback = new RequestFeedback();
  readonly #handlers: ReadonlyMap<string, Handler>;

  readonly #quota;
  readonly #deadline: ExecutionDeadline;
  readonly #telemetry?: SqliteTelemetryStore;
  readonly #consultation: Consultation | undefined;
  readonly #rateFeedback = new RateLimitFeedback();

  constructor(handlers: ReadonlyMap<string, Handler>, quota: { limiter: RateLimiter; principal: string; scopes: readonly string[] }, consultation?: Consultation, telemetry?: SqliteTelemetryStore, deadline = new ExecutionDeadline()) {
    if (!quota?.limiter || !quota.principal || !Array.isArray(quota.scopes)) throw new Error("Authenticated operation quota is required.");
    this.#telemetry = telemetry;
    this.#deadline = deadline;
    this.#quota = { ...quota, scopes: [...quota.scopes] };
    this.#handlers = new Map(handlers);
    if (consultation && (consultation.scope.principal !== quota.principal || !consultation.policy)) {
      throw new Error("Guide scope must match the authenticated principal.");
    }
    this.#consultation = consultation && { policy: consultation.policy, scope: { ...consultation.scope } };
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
          return { content: [{ type: "text", text: this.#rateFeedback.markdown(decision.retryAfterSeconds) }], isError: true };
        }
      } catch {
        this.#telemetry?.record("protection_unavailable", name);
        return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n" }], isError: true };
      }
    }
    signal.throwIfAborted();
    const tool = ToolBoundary.#catalog.get(name);
    if (tool) {
      const required = name.startsWith("write_") ? "pmcp:write" : "pmcp:read";
      if (!this.#quota.scopes.includes(required)) {
        this.#telemetry?.record("permission_denied", name);
        return { content: [{ type: "text", text: "# Error: FORBIDDEN\n\nProblem: Insufficient permission for this operation.\n" }], isError: true };
      }
    }
    const result = ToolBoundary.#validator.validate(name, args);
    if (!result.valid) {
      this.#telemetry?.record("request_invalid", name);
      return { content: [{ type: "text", text: this.#feedback.format(name, result.errors, result.unknownTool) }], isError: true };
    }
    signal.throwIfAborted();
    if (name === "write_guide" || name === "write_knowledge") {
      // A transport without verified credential context cannot enable writes.
      if (!this.#consultation) {
        this.#telemetry?.record("guide_unavailable", name);
        return this.#result({
        markdown: "# Error: UNAVAILABLE\n\nProblem: Verified guide consultation is unavailable.\n", isError: true
        });
      }
      const { policy, scope } = this.#consultation;
      if (name === "write_guide") {
        const delivery = await policy.deliver(scope);
        if (delivery.isError) this.#telemetry?.record("guide_unavailable", name);
        return this.#result(delivery);
      }
      const denied = await policy.beforeWrite(scope);
      if (denied) {
        if (denied.markdown.startsWith("# Error: UNAVAILABLE\n")) this.#telemetry?.record("guide_unavailable", name);
        return this.#result(denied);
      }
    }
    signal.throwIfAborted();
    const handler = this.#handlers.get(name);
    if (!handler) {
      this.#telemetry?.record("handler_unavailable", name);
      return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n\nProblem: This operation is not implemented.\n" }], isError: true };
    }
    return this.#result(await handler(args, signal));
  }

  #result(response: HandlerResult) {
    return { content: [{ type: "text", text: response.markdown }], ...(response.isError ? { isError: true } : {}) };
  }
}
