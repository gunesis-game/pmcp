/** Bounded user-facing guidance; never returns raw validator expressions or input values. */
export class RequestFeedback {
  format(name: string, errors: readonly { keyword: string; instanceLocation: string }[], unknownTool = false): string {
    if (unknownTool) return "# Error: INVALID_REQUEST\n\nProblem: Unknown PMCP tool. Use tools/list to discover the five operations.\n";
    const examples: Record<string, string> = {
      search_guide: "{}",
      write_guide: "{}",
      search_knowledge: '{"kinds":["collection"]}',
      get_knowledge: '{"references":["authentication"]}',
      write_knowledge: '{"operation":"update","markdown":"# Collection: authentication\\n\\n## Section: login@r3\\n\\nUpdated guidance."}'
    };
    const hints: Record<string, string> = {
      references: "references must be a nonempty array of distinct knowledge references, e.g. authentication#section/login.",
      known: "known must contain distinct exact revision-pinned references.",
      max_bytes: "max_bytes must be an integer from 1024 to 65536.",
      overview: "overview must be a Boolean.",
      limit: "limit must be an integer from 1 to 50.",
      kinds: "kinds must be a nonempty list of collection, section, context or rule.",
      scope: "scope must contain distinct lowercase kebab-case collection names.",
      where_used: "where_used must be a qualified item reference, optionally pinned.",
      cursor: "cursor must be a nonblank continuation token.",
      operation: "operation must be create, replace or update.",
      markdown: "markdown must be nonblank Markdown.",
      remove: "remove must contain distinct revision-pinned section references.",
      collection: "collection must be a valid collection reference.",
      query: "query must be nonblank text."
    };
    const messages = new Set<string>();
    for (const error of errors) {
      const property = /^#\/([^/]+)/.exec(error.instanceLocation)?.[1];
      if (property && Object.hasOwn(hints, property)) messages.add(hints[property]!);
      else if (error.keyword === "additionalProperties") messages.add("Remove unsupported request properties.");
    }
    if (!messages.size) messages.add("Supply the required arguments and a valid combination for this operation.");
    return "# Error: INVALID_REQUEST\n\n" +
      // The fixed hint vocabulary already bounds the number and size of problems.
      [...messages].map(message => "Problem: " + message).join("\n") +
      "\nFix: " + (examples[name] ?? "{}") + "\n";
  }
}
