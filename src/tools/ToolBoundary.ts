import type { RateLimiter } from "../security/RateLimiter.ts";
import type { GuideConsultation } from "../security/GuideConsultation.ts";
import type { GuideScope } from "../security/GuideDeliveryStore.ts";
import { RateLimitFeedback } from "../security/RateLimitFeedback.ts";
import { ToolCatalog } from "./ToolCatalog.ts";
import { RequestValidator } from "./RequestValidator.ts";
import { RequestFeedback } from "./RequestFeedback.ts";

type HandlerResult = { readonly markdown: string; readonly isError?: boolean };
type Handler = (args: unknown) => HandlerResult | Promise<HandlerResult>;
type Consultation = Readonly<{ policy: GuideConsultation; scope: GuideScope }>;

/** Transport-neutral MCP tool list/call boundary. Handlers are supplied by the application. */
export class ToolBoundary {
  readonly #catalog = new ToolCatalog();
  readonly #validator = new RequestValidator(this.#catalog);
  readonly #feedback = new RequestFeedback();
  readonly #handlers: ReadonlyMap<string, Handler>;

  readonly #quota;
  readonly #consultation: Consultation | undefined;
  readonly #rateFeedback = new RateLimitFeedback();

  constructor(handlers: ReadonlyMap<string, Handler>, quota: { limiter: RateLimiter; principal: string; scopes: readonly string[] }, consultation?: Consultation) {
    if (!quota?.limiter || !quota.principal || !Array.isArray(quota.scopes)) throw new Error("Authenticated operation quota is required.");
    this.#quota = { ...quota, scopes: [...quota.scopes] };
    this.#handlers = new Map(handlers);
    if (consultation && (consultation.scope.principal !== quota.principal || !consultation.policy)) {
      throw new Error("Guide scope must match the authenticated principal.");
    }
    this.#consultation = consultation && { policy: consultation.policy, scope: { ...consultation.scope } };
  }

  listTools() {
    return { tools: this.#catalog.list() };
  }

  async callTool(name: string, args: unknown = {}) {
    {
      try {
        const decision = await this.#quota.limiter.operation(this.#quota.principal, name);
        if (!decision.allowed) return { content: [{ type: "text", text: this.#rateFeedback.markdown(decision.retryAfterSeconds) }], isError: true };
      } catch {
        return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n" }], isError: true };
      }
    }
    const tool = this.#catalog.get(name);
    if (tool) {
      const required = name.startsWith("write_") ? "pmcp:write" : "pmcp:read";
      if (!this.#quota.scopes.includes(required)) return { content: [{ type: "text", text: "# Error: FORBIDDEN\n\nProblem: Insufficient permission for this operation.\n" }], isError: true };
    }
    const result = this.#validator.validate(name, args);
    if (!result.valid) {
      return { content: [{ type: "text", text: this.#feedback.format(name, result.errors, result.unknownTool) }], isError: true };
    }
    if (name === "write_guide" || name === "write_knowledge") {
      // A transport without verified session/credential context cannot enable writes.
      if (!this.#consultation) return this.#result({
        markdown: "# Error: UNAVAILABLE\n\nProblem: Verified guide consultation is unavailable.\n", isError: true
      });
      const { policy, scope } = this.#consultation;
      if (name === "write_guide") return this.#result(await policy.deliver(scope));
      const denied = await policy.beforeWrite(scope);
      if (denied) return this.#result(denied);
    }
    const handler = this.#handlers.get(name);
    if (!handler) {
      return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n\nProblem: This operation is not implemented.\n" }], isError: true };
    }
    return this.#result(await handler(args));
  }

  #result(response: HandlerResult) {
    return { content: [{ type: "text", text: response.markdown }], ...(response.isError ? { isError: true } : {}) };
  }
}
