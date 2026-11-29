import { ToolCatalog } from "./ToolCatalog.ts";
import { RequestValidator } from "./RequestValidator.ts";
import { RequestFeedback } from "./RequestFeedback.ts";

type HandlerResult = { readonly markdown: string; readonly isError?: boolean };
type Handler = (args: unknown) => HandlerResult | Promise<HandlerResult>;

/** Transport-neutral MCP tool list/call boundary. Handlers are supplied by the application. */
export class ToolBoundary {
  readonly #catalog = new ToolCatalog();
  readonly #validator = new RequestValidator(this.#catalog);
  readonly #feedback = new RequestFeedback();
  readonly #handlers: ReadonlyMap<string, Handler>;

  constructor(handlers: ReadonlyMap<string, Handler>) {
    this.#handlers = new Map(handlers);
  }

  listTools() {
    return { tools: this.#catalog.list() };
  }

  async callTool(name: string, args: unknown = {}) {
    const result = this.#validator.validate(name, args);
    if (!result.valid) {
      return { content: [{ type: "text", text: this.#feedback.format(name, result.errors, result.unknownTool) }], isError: true };
    }
    const handler = this.#handlers.get(name);
    if (!handler) {
      return { content: [{ type: "text", text: "# Error: UNAVAILABLE\n\nProblem: This operation is not implemented.\n" }], isError: true };
    }
    const response = await handler(args);
    return { content: [{ type: "text", text: response.markdown }], ...(response.isError ? { isError: true } : {}) };
  }
}
