/** Same bounded Markdown error for direct HTTP and MCP tool calls. */
export class RateLimitFeedback {
  markdown(seconds: number) {
    return "# Error: RATE_LIMITED\n\nProblem: Request limit exceeded.\nRetry after: " + seconds + " seconds.\n";
  }

  response(seconds: number) {
    return new Response(this.markdown(seconds), {
      status: 429,
      headers: { "Content-Type": "text/markdown; charset=utf-8", "Retry-After": String(seconds), "Cache-Control": "no-store" }
    });
  }
}
