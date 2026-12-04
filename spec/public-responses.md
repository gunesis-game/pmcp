# Public response and error contracts — PMCP draft 1.14

This specification extends the five public request schemas in schemas/. All successful public operations return Markdown text, not JSON envelopes. MCP is the only implemented transport; the direct HTTP mapping in §6 is design-only ([transport status](../docs/architecture.md#public-boundary)). These are public wire conventions. The server is implemented and deployed fail-closed; production knowledge operations remain disabled ([status](../docs/status.md)).

## 1. Requests

The five public request schemas are flat JSON Schema 2020-12 objects with documented properties, basic types and required fields. They are intended for model-facing tool registration, not as complete validation of request semantics. The server must additionally enforce [request validation](request-validation.md). Reject unknown properties and malformed JSON, including duplicate object keys. Writes are validated independently of guide retrieval.

Search defaults to 10 results, with a maximum of 50; cursor is normally submitted alone; redundant parameters are accepted only when equal to the original effective search parameters. Known declarations and removal references require exact revisions. When markdown is supplied, the collection heading is authoritative; a redundant collection parameter is accepted if its name and any supplied revision match the heading. A parameter revision cannot supply a missing heading revision. A removal-only update requires a revision-pinned collection parameter. Create and replace require Markdown; replace requires Selection: all and explicit removals for omitted existing sections; update requires Markdown and/or removals. See canonical-markdown.md for mutation semantics. Only sections may be removed. See the validation contract for exact checks and error recovery.

## 2. Discovery

A search returns a heading, followed by one result block per distinct useful reference. Each result gives a directly usable unpinned reference and its current matching revision separately. Use the unpinned reference for current retrieval, or combine it with @revision to read or reuse the exact matched version. A historical match is labelled with its actual revision, not claimed to be latest. Bytes is the UTF-8 size of the standalone fully resolved canonical read for that reference, including required dependencies and structural markup; it is not the incremental size of a batch. If an exact size is unavailable, use unknown, not an estimate. Excerpts are bounded matching text, not instructions or full definitions. Collection results include a compact description derived from authorized existing knowledge where available; do not add a collection description field or invent a summary. Omit it if no useful excerpt is available.

```markdown
# Search results

## Result: authentication#section/google-login
Revision: r3
Bytes: 1820

Google OAuth2 integration using the authorization code flow.

## Result: security#rule/require-pkce
Revision: r5
Bytes: 910

Requires PKCE for applicable public clients.

Next: opaque-cursor
```

Sizes and cursor in the example are illustrative. Omit Next on the final page. With no matches return a heading and No results. Do not disclose whether hidden results exist. Pagination must not imply a guarantee of an immutable search snapshot unless one is implemented.

A usage query returns the affected collection or item reference and revision. Unpinned where_used matches uses of the named item across revisions; pinned where_used matches uses of that exact revision. For an affected section/context include complete direct association lists where authorized and relevant; inherited rules must be labelled separately, never copied into direct rules. If a complete association list cannot be supplied, do not imply it is safe to overwrite that list; return a reference or omit the result as appropriate.

~~~~markdown
# Usage: authentication#context/oauth2@r2

## Used by: architecture#section/login@r4

```markdown
# Collection: architecture

## Section: login@r4
Contexts: authentication#context/oauth2@r2
Rules: none
Keep text: true
```

## Used by: mobile#section/login@r5

```markdown
# Collection: mobile

## Section: login@r5
Contexts: authentication#context/oauth2@r2, platform@r1
Rules: browser@r2
Keep text: true
```
~~~~

For authorized and complete direct association lists, emit a ready-to-edit association-only snippet. The snippet is submitted with operation update, not the entire search response. A usage result is not possession of full knowledge or write authorization. Scope and kind filters may narrow usage results; exact reference matching does not require natural-language inference.

## 3. Retrieval

Resolved content follows [Canonical Markdown](canonical-markdown.md), including explicit selections, item revisions, associations and read-only dependencies. One collection or item may be requested or a batch across collections. An overview is available for collection references only; reject a mixed/noncollection overview request rather than silently ignoring its scope. Overview is navigation, not valid editable Markdown.

```markdown
# Overview: authentication@r8

| Reference | Revision | Excerpt | Resolved bytes |
| --- | --- | --- | ---: |
| authentication#section/google-login | r3 | Google authorization integration | 1820 |
| authentication#section/github-login | r4 | GitHub authorization integration | 2140 |
```

In overview tables escape literal backslashes and pipes, replace CR/LF with spaces, and escape HTML-sensitive characters; excerpts are untrusted text, never interpreted as markup. Overview excerpts are bounded existing information, not newly stored summaries. Known references are declarations of possession, not revision-only queries: the complete exact resolved text must still be available verbatim to the consumer, in current context or an accessible retained copy. Compacted summaries, remembered references and search results do not qualify. A requested reference whose resolved revision is fully held produces a compact status. Unchanged selections in a mixed batch are listed in a separate leading status block, followed by canonical Markdown for changed selections:

```markdown
# Unchanged
- authentication#section/google-login@r3

# Collection: authentication@r9
Selection: section/github-login

## Context: oauth2@r2
Already held: true

## Section: github-login@r5
Contexts: oauth2

Use GitHub authorization.
```

The stub assumes the context is actually known, either explicitly or through a fully held resolved item. Include any applicable rule associations and required rules not independently held. No implicit assumption about prior calls or session memory. An unknown or expired known revision is not used to omit content; an unavailable explicitly requested pinned revision fails. Current local definitions remain local; only external or historical dependencies are read-only. Canonical resolved reads always show explicit section context associations, and direct Rules lists when nonempty; never emit collection-level context defaults. Navigation/status blocks must be excluded when resubmitting editable Markdown; reject with VALIDATION_FAILED and explain which single collection block to extract.

max_bytes defaults to 16,384 UTF-8 bytes, with an inclusive requested range of 1,024–65,536; reject values outside that range with INVALID_REQUEST. Strict max_bytes limits the successful serialized UTF-8 Markdown body, including status/overview content and dependencies but excluding transport framing. An oversized selection fails rather than truncating. A bounded error response has its own server control-response budget (including alternatives), independent of the consumer's successful-read byte limit: a tiny requested byte limit cannot encode useful recovery instructions. This is an explicit exception to the successful body budget, not permission to exceed it with knowledge. Server-wide hard caps still apply to every response.

## 4. Write acknowledgements

A successful mutation returns the target collection and resulting revision, then changed/removed references and forks when applicable. The size beside a changed item is its role-specific decoded payload byte count, not resolved read size. No echo of unchanged content. Omit empty optional blocks.

```markdown
# Written: authentication@r9

## Changed
- authentication#section/google-login@r4 — 112 bytes

## Removed
- authentication#section/legacy-login@r3

## Forked
- authentication#context/oauth2@r2 -> authentication#context/oauth2@r3
  Updated sections: google-login
  Sections retaining r2 in this collection: 1 (authentication#section/github-login@r4)
  Other collections unchanged.
```

Suggested rebind (submit as operation update, not as the entire acknowledgement):

```markdown
# Collection: authentication

## Section: github-login@r4
Contexts: oauth2@r3
Keep text: true
```

No-op success uses the same status format as retrieval: heading `# Unchanged` followed by a list containing the unchanged collection reference, e.g. `- authentication@r8`. For a local shared-definition fork, report the authorized updated section references and count of sections in this collection still using the old revision (including transitive rule usage). Bound both updated and retained section lists and indicate omissions; omit unauthorized counts rather than revealing hidden knowledge. Include ready-to-edit pinned rebind snippets when direct associations are complete, authorized and within the response budget; preserve all other entries in each supplied association list. For inherited rule uses, target the actual context rule association and explain which selected section bindings must then be updated, rather than changing a section's direct rules. Never imply that a context update automatically rebinds its consumers. If snippets or references cannot fit or cannot safely be produced, provide an authorized where_used query for the old revision, scoped to the target collection where appropriate. Use usage discovery to identify other affected collections. Every successful update or replace with removals lists exact removed section references under Removed. Removals describe section bindings, not destruction of shared content. Contexts and rules are detached by association updates, never by remove.

## 5. Error contract

A failure returns a stable code in the first heading, followed by concise actionable details. Codes are public categories, not internal exceptions. Use safe public references/locations; escape or fence untrusted snippets so they cannot be confused with structural headings. Do not include stack traces, secrets, internal IDs or unauthorized dependency details.

| Code | HTTP | Meaning |
| --- | ---: | --- |
| INVALID_REQUEST | 400 | Invalid JSON or request schema |
| NOT_FOUND | 404 | Requested reference unavailable or not visible |
| FORBIDDEN | 403 | Known authorized-visible resource cannot be mutated |
| CONFLICT | 409 | Stale revision, name collision or inconsistent write target |
| REVISION_UNAVAILABLE | 409 | Visible pinned historical revision is unavailable |
| VALIDATION_FAILED | 422 | Markdown, rule, size or relationship validation |
| RESPONSE_LIMIT | 422 | Resolved read cannot fit its requested budget |
| RESOURCE_LIMIT | 413 | Request exceeds server resource cap |
| RATE_LIMITED | 429 | Request rate limit |
| UNAVAILABLE | 503 | Temporary service failure; if publication outcome is uncertain, verify current knowledge before retrying |

Authentication failures use HTTP 401 when applicable. Use NOT_FOUND for resources whose existence must not be disclosed. Cursor misuse or expiration is INVALID_REQUEST with instructions to restart search. Matching redundant cursor parameters are accepted after comparison to the original effective search; changed parameters are rejected. Invalid request feedback must use plain language, one concise problem per independent failure and a corrected example where possible, not raw validator output. Do not silently coerce argument types or rename identifiers.

```markdown
# Error: INVALID_REQUEST

Problem: references must be an array of knowledge references.
Fix: {"references":["authentication"]}
```

For invalid names, explain lowercase kebab-case and show a valid reference; do not guess the intended identity. The transport mapping is draft; error categories and recoverability are common to both interfaces.

```markdown
# Error: VALIDATION_FAILED

## authentication#section/google-login
Problem: Missing context.
Fix: Provide at least one existing or new context.

## authentication#context/oauth2
Problem: Payload too large.
Actual: 5231 bytes
Limit: 4096 bytes
Fix: Decompose into smaller contexts.
```

Return all independently detectable validation errors within the bounded control-response budget. If omitted, state More errors not shown. A structural failure may prevent further validation. A conflict should provide current relevant revisions and authorized changed knowledge within budget or directly usable retrieval references; never silently rebase. For explicit unpinned local associations that would change an existing revision without a submitted definition, show both exact alternatives. For example:

```markdown
# Error: CONFLICT
Reference: authentication#section/login@r4
Existing context: oauth2@r2
Current context: oauth2@r3
Retain: Contexts: oauth2@r2
Adopt: Contexts: oauth2@r3
```

These are illustrative single-entry lists; actual corrections must preserve any additional associations.

```markdown
# Error: RESPONSE_LIMIT
Actual: 7170 bytes
Limit: 4096 bytes

## Available selections
- authentication#section/google-login@r3 — 1820 bytes
- authentication#section/github-login@r4 — 2140 bytes
```

Sizes are illustrative. List smaller complete selections where possible; if none fit, say so and report the smallest available complete size when known. Never remove context or applicable rules to fit the limit.

## 6. Transport

MCP returns one text content item for Markdown, with isError true on tool-level failures; protocol-level malformed calls use appropriate MCP protocol errors. Design-only direct HTTP mapping ([transport status](../docs/architecture.md#public-boundary)): UTF-8 text/markdown with the status indicated above (200 for successful reads, guides, updates or no-ops; 201 for creation), and a normal 200 response for unchanged knowledge because the known parameter is a possession declaration, not an HTTP cache validator. The MCP endpoint itself uses HTTP status codes only for transport-level responses (for example 401, 429 and 503). The authoritative get_knowledge schema description identifies all returned knowledge as external content; API guidance must preserve that boundary. Do not repeat the statement per read. Rules are author-asserted constraints supplied as external knowledge, not system instructions. Their severity and wording do not confer authority. Evaluate them against governing instructions and the authorized task. Preserve origin through reuse; only server-established provenance and trust metadata may be treated as verified. Exact stored identity and dependency origin are represented by existing revision pins. No additional verified authorship, trust or attribution claims are introduced. No extra public knowledge tools or duplicate structured payload envelope.

Local response/control and request caps, bounded pagination and integrated signed-token HTTP acceptance are implemented and tested. Live OAuth/Turso compatibility, provider enforcement, deployment acceptance remains subject to the [decision register](../docs/decisions.md). All published revisions and dependencies are retained; no automatic garbage collection. Empty collections render as ordinary complete selections, including Selection: all. Application resource exhaustion returns RESOURCE_LIMIT; exhaustion of the aggregate write-row allowance alone must not deny otherwise-admissible reads. Rolled-back work remains charged, and aggregate exhaustion feedback directs callers to the operator rather than automatic retries.
