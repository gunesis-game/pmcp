import type { GuideDeliveryStore, GuideScope } from "./GuideDeliveryStore.ts";

type Result = { readonly markdown: string; readonly isError?: boolean };

/** Shared write-guide policy. Call only after authentication, scope and request validation. */
export class GuideConsultation {
  readonly #store: GuideDeliveryStore;
  readonly #guide: string;
  readonly #version: string;

  constructor(store: GuideDeliveryStore, guide: string, version: string) {
    if (!store || typeof guide !== "string" || !guide.trim() ||
        new TextEncoder().encode(guide).byteLength > 4096 ||
        typeof version !== "string" || !version.length || version.length > 128) {
      throw new Error("Invalid writing guide configuration.");
    }
    this.#store = store;
    this.#guide = guide;
    this.#version = version;
  }

  async deliver(scope: GuideScope): Promise<Result> {
    const result = { markdown: this.#guide };
    try {
      await this.#store.record(scope, this.#version);
      return result;
    } catch {
      return this.#unavailable();
    }
  }

  async beforeWrite(scope: GuideScope): Promise<Result | undefined> {
    try {
      if (await this.#store.has(scope, this.#version)) return undefined;
      const result = {
        markdown: "# Error: GUIDE_REQUIRED\n\nThe writing guide below has now been delivered. Review its requirements and resubmit your request for validation.\n\n" + this.#guide,
        isError: true
      };
      await this.#store.record(scope, this.#version);
      return result;
    } catch {
      return this.#unavailable();
    }
  }

  #unavailable(): Result {
    return { markdown: "# Error: UNAVAILABLE\n\nProblem: Guide consultation state is unavailable.\n", isError: true };
  }
}
