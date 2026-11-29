import type { RateLimiter } from "./RateLimiter.ts";
import { RateLimitFeedback } from "./RateLimitFeedback.ts";

/** Runs before authentication or body parsing. The host supplies a verified network peer. */
export class IngressGate {
  readonly #limiter: RateLimiter;
  readonly #feedback = new RateLimitFeedback();

  constructor(limiter: RateLimiter) {
    this.#limiter = limiter;
  }

  async check(peer: string): Promise<Response | undefined> {
    try {
      const result = await this.#limiter.ingress(peer);
      return result.allowed ? undefined : this.#feedback.response(result.retryAfterSeconds);
    } catch {
      return new Response("# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n", {
        status: 503, headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
  }
}
