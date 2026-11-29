/** Shared bounded protection feedback for HTTP ingress and MCP tool calls. */
export class RateLimitFeedback {
  static unavailableMarkdown(){
    return "# Error: UNAVAILABLE\n\nProblem: Request protection is unavailable.\n";
  }

  static markdown(seconds: number) {
    return "# Error: RATE_LIMITED\n\nProblem: Request limit exceeded.\nRetry after: " + seconds + " seconds.\n";
  }

  static response(seconds: number) {
    return new Response(this.markdown(seconds), {
      status: 429,
      headers: { "Content-Type": "text/markdown; charset=utf-8", "Retry-After": String(seconds), "Cache-Control": "no-store" }
    });
  }
}
