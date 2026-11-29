# Public response and error contracts — PMCP draft 1.10

This specification extends the five public request schemas in schemas/. All successful public operations return Markdown text, not JSON envelopes. MCP and HTTP expose the same semantics. These are draft wire conventions, not an implemented server.

## 1. Requests

The five standalone schemas use JSON Schema 2020-12. Reject unknown properties, duplicate array entries, malformed references and empty required lists. Guide tools accept an empty object. Search needs a criterion or cursor; cursor is submitted alone, continuing the original authorized search and page size. A cursor is opaque and is not a knowledge reference. Known declarations and removal references require exact revisions. A remove-only update requires base_revision. A create cannot carry base_revision or remove; a replace cannot carry remove. An update needs markdown and/or remove.

JSON Schema checks the request shape, not Markdown, authorization, collection identity, revision existence, operation intent inside Markdown, dependency validity or current state. Those are validated by PMCP. For example, the schema permits a removal reference from another collection syntactically, but the server must reject that target. Guide delivery is checked before parsing the knowledge payload. Reject malformed JSON and duplicate object keys before schema validation.

Integer values are bounded to the JavaScript safe integer range. Operational page, request, response, reference and resource caps may be smaller; their numeric values are to be finalized and enforced independently of the request schemas.

## 2. Discovery

A search returns a heading, followed by one result block per distinct useful reference. The first line of each block is a directly usable revision-pinned reference. Bytes is the UTF-8 size of the standalone fully resolved canonical read for that reference, including required dependencies and structural markup; it is not the incremental size of a batch. If an exact size is unavailable, use unknown, not an estimate. Excerpts are bounded matching text, not instructions or full definitions.

```markdown
# Search results

## authentication#section/google-login@r3
Bytes: 1820

Google OAuth2 integration using the authorization code flow.

## security#rule/require-pkce@r5
Bytes: 910

Requires PKCE for applicable public clients.

Next: opaque-cursor
```

Sizes and cursor in the example are illustrative. Omit Next on the final page. With no matches return a heading and No results. Do not disclose whether hidden results exist. Pagination must not imply a guarantee of an immutable search snapshot unless one is implemented.

A usage query returns the affected collection or item reference and revision. For an affected section/context include complete direct association lists where authorized and relevant; inherited rules must be labelled separately, never copied into direct rules. Where authorization prevents exposing a complete association list, do not imply it is safe to overwrite that list; return a reference or omit the result as appropriate.

```markdown
# Usage: authentication#context/oauth2@r2

## architecture#section/login@r4
Contexts: authentication#context/oauth2@r2
Rules: none

## mobile#section/login@r5
Contexts: authentication#context/oauth2@r2, mobile#context/platform@r1
Rules: mobile#rule/browser@r2
```

The consumer can submit an association-only update using Keep text: true and the section's base revision. A usage result is not possession of the full knowledge payload and does not grant write authorization. Scope and kind filters may narrow usage results; exact reference matching does not require natural-language inference.

## 3. Retrieval

Resolved content follows [Canonical Markdown](canonical-markdown.md), including explicit selections, item revisions, associations and read-only dependencies. One collection or item may be requested or a batch across collections. An overview is available for collection references only; reject a mixed/noncollection overview request rather than silently ignoring its scope. Overview is navigation, not valid editable Markdown.

```markdown
# Overview: authentication@r8

| Reference | Resolved bytes |
| --- | ---: |
| authentication#section/google-login@r3 | 1820 |
| authentication#section/github-login@r4 | 2140 |
```

Known references are declarations of possession, not revision-only queries. A requested reference whose resolved revision is fully held produces a compact status. Unchanged selections in a mixed batch are listed in a separate leading status block, followed by canonical Markdown for changed selections:

```markdown
# Unchanged
- authentication#section/google-login@r3

# Collection: authentication@r9
Selection: section/github-login

## Section: github-login@r5
Contexts: authentication#context/oauth2@r2

Use GitHub authorization.

# Dependencies (read-only)

## Context: authentication#context/oauth2@r2
Already held: true
```

The stub assumes the context is actually known, either explicitly or through a fully held resolved item. Include any applicable rule associations and required rules not independently held. No implicit assumption about prior calls or session memory. An unknown or expired known revision is not used to omit content; an unavailable explicitly requested pinned revision fails. Navigation/status blocks must be excluded when resubmitting editable Markdown.

Strict max_bytes limits the successful serialized UTF-8 Markdown body, including status/overview content and dependencies but excluding transport framing. An oversized selection fails rather than truncating. A bounded error response has its own server control-response budget (including alternatives), independent of the consumer's successful-read byte limit: a tiny requested byte limit cannot encode useful recovery instructions. This is an explicit exception to the successful body budget, not permission to exceed it with knowledge. Server-wide hard caps still apply to every response.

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
  Other collections unchanged.
```

No-op success returns `# Unchanged: authentication@r8` with the unchanged collection revision. Fork counts may be reported only when authorized; use usage discovery to identify other affected collections. Removals describe collection bindings, not destruction of shared content.

## 5. Error contract

A failure returns a stable code in the first heading, followed by concise actionable details. Codes are public categories, not internal exceptions. Use safe public references/locations; escape or fence untrusted snippets so they cannot be confused with structural headings. Do not include stack traces, secrets, internal IDs or unauthorized dependency details.

| Code | HTTP | Meaning |
| --- | ---: | --- |
| INVALID_REQUEST | 400 | Invalid JSON or request schema |
| GUIDE_REQUIRED | 428 | Current writing guide not delivered |
| NOT_FOUND | 404 | Requested reference unavailable or not visible |
| FORBIDDEN | 403 | Known authorized-visible resource cannot be mutated |
| CONFLICT | 409 | Stale revision, name collision or inconsistent write target |
| REVISION_UNAVAILABLE | 409 | Visible pinned historical revision is unavailable |
| VALIDATION_FAILED | 422 | Markdown, rule, size or relationship validation |
| RESPONSE_LIMIT | 422 | Resolved read cannot fit its requested budget |
| RESOURCE_LIMIT | 413 | Request exceeds server resource cap |
| RATE_LIMITED | 429 | Request rate limit |
| UNAVAILABLE | 503 | Temporary service failure |

Authentication failures use HTTP 401 when applicable. Use NOT_FOUND for resources whose existence must not be disclosed. Cursor misuse or expiration is INVALID_REQUEST with instructions to restart search. The transport mapping is draft; error categories and recoverability are common to both interfaces.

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

Return all independently detectable validation errors within the bounded control-response budget. If omitted, state More errors not shown. A structural failure may prevent further validation. A conflict should provide current relevant revisions and authorized changed knowledge within budget or directly usable retrieval references; never silently rebase. Include the current complete writing guide on the first GUIDE_REQUIRED rejection and register its delivery; no mutation, even for an otherwise valid payload. The required guide is at most 4096 UTF-8 bytes, and the server control budget must accommodate it plus the error header.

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

MCP returns one text content item for Markdown, with isError true on tool-level failures; protocol-level malformed calls use appropriate MCP protocol errors. HTTP returns UTF-8 text/markdown with the status indicated above (200 for successful reads, guides, updates or no-ops; 201 for creation). Use a normal 200 response for unchanged knowledge because the known parameter is a possession declaration, not an HTTP cache validator. The rule-authority statement is part of tool descriptions and API guidance, not repeated per read. No extra public knowledge tools or duplicate structured payload envelope.

Remaining design: authentication and guide-delivery scope for MCP and stateless HTTP, revision retention, response/control and request caps, operational pagination limits and deployment. Implementation must exercise these contracts against the acceptance fixtures.
