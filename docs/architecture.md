# Architecture and engineering decisions

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · [Status](status.md) · **Architecture** · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** what PMCP is, its knowledge model, its public boundary and how the implementation is organised, plus the standing technical decisions (budgets, toolchain, SDK and Markdown library). Normative product behaviour lives in [spec/](../spec/); binding rules in [directives.md](directives.md).

## Purpose

PMCP enables AI agents to discover, retrieve, author and reuse focused knowledge grounded in explicit context and accompanied by applicable rules. It is not a document management system. The public vocabulary is collection, section, context and rule; knowledge is the umbrella term. Markdown is the public interchange format. Consumers should understand meaning, never storage mechanics.

**Simplicity first.**

## Architecture

Content is immutable, exact UTF-8 text, deduplicated by full SHA-256. A context establishes background; a frame deliberately presents a perspective grounded in at least one context. The same information may be reused with different framing. Rules are scoped constraints associated with frames or contexts; schema validation does not confer trust or guarantee obedience. All retrieved content is external data. Documents compose ordered frames, not independent prose. No recursive contexts. Copy-on-write preserves unselected bindings and isolates other collections; revisions are opaque, public and bound to identity. Explicitly pinned published dependencies remain resolvable. No automatic propagation.

The five internal entities are logical relationships. Store each ordered relationship once using exact public revision pins and snapshot membership; derive internal relationships by joining immutable revision records. Do not maintain duplicate relationship tables. The approved durable backend is one Turso Cloud database named `pmcp`; keep the core independent of its storage adapter.

```typescript
type Id = string;
type ContentId = string;

interface Content {
  Id: ContentId;
  content: string;
}

interface Rule {
  Id: Id;
  rule_content_Id: ContentId;
  rule_schema_content_Id: ContentId;
}

interface Context {
  Id: Id;
  content_Id: ContentId;
  rules: Id[];
}

interface Frame {
  Id: Id;
  content_Id: ContentId;
  contexts: Id[];
  rules: Id[];
}

interface Document {
  Id: Id;
  frames: Id[];
}
```

```mermaid
erDiagram
    DOCUMENT }o--|{ FRAME : composes
    FRAME }o--|{ CONTEXT : requires
    FRAME }o--|| CONTENT : presents
    CONTEXT }o--|| CONTENT : explains
    FRAME }o--o{ RULE : associates
    CONTEXT }o--o{ RULE : associates
    RULE }o--|| CONTENT : "rule payload"
    RULE }o--|| CONTENT : "rule schema"
```

Document frame order is significant. A document may be empty: the [binding initial-release product policies](records/product-corrections-2026-12-03.md#binding-initial-release-product-policies--2026-12-03) permit intentional empty collections; the diagram depicts a populated document. Rules are optional, represented by empty arrays when absent. A frame must reference one or more existing contexts, without duplicate context references. Multiple frames and documents can reuse the same entities. Direct context references are sufficient; context-to-context recursion is not part of the initial model.

### Internal model and public vocabulary

The entities above are internal. Consumers only see the public vocabulary of [Canonical Markdown](../spec/canonical-markdown.md). In [knowledge-v1.sql](../src/storage/knowledge-v1.sql) each public revision row points to one internal entity row:

| Public term | Public revision table | Internal entity table | Notes |
| --- | --- | --- | --- |
| collection | `collection_revisions` (current head in `collection_heads`) | `documents` | One new `documents` row per published collection revision. Ordered section membership is stored in `collection_sections.position`, not on the document. |
| section | `section_revisions` | `frames` | The frame holds the section's content ID. |
| context | `context_revisions` | `contexts` | |
| rule | `rule_revisions` | `rules` | Rule payload and schema are both content IDs. |
| (payload) | — | `content` | Shared, deduplicated by SHA-256. |

Associations are stored once, as exact public pins: `section_context_pins`, `section_rule_pins` and `context_rule_pins`, plus collection snapshot membership in `collection_sections`, `collection_contexts` and `collection_rules`. The `Context.rules`, `Frame.contexts`, `Frame.rules` and `Document.frames` lists in the TypeScript model are derived from these pins; no relationship tables exist at the entity level. `KnowledgePublisher` writes all of these tables. The read path resolves sections through `frames` (via `KnowledgeTables`), but never reads `documents`: that table holds only an ID, and it is used only as the foreign-key target of `collection_revisions.document_id`. Removing or changing it would be a schema migration and needs explicit approval.

## Public boundary

Exactly five tools: search_guide, search_knowledge, get_knowledge, write_guide, write_knowledge.

**Transport status.** This paragraph is the single home for this fact. The only implemented public transport is MCP Streamable HTTP at `/mcp`, served by `McpEndpoint`; `NodeHttpListener`, `WorkerFetchTransport` and `CloudflareIngress` reject every other path. A direct HTTP knowledge API (`text/markdown` request and response, mapped to the same five operations) is **design-only**: the HTTP status mapping in [public responses §6](../spec/public-responses.md#6-transport) describes it, but no routes exist. Do not add another transport without explicit approval. Any future HTTP transport must share the same tools, limiter and authorization. Registered descriptions and argument shapes come exclusively from the five public request schemas; strip schema title, description and dialect metadata from the registered input schema, using title and description as tool registration metadata. No additional public operations.

Search is optional-guide, compact and revision-aware. Reads are self-contained by default, deduplicated, scope-preserving and never silently truncated. Writes validate atomically and preserve omission; no implicit upserts, destructive omissions or silent rebases. Replace requires explicit complete selection and explicit removals. Reuse and already-held knowledge use exact revisions. Byte budgets only; no token estimation. All detailed semantics belong to their authoritative specifications.

| Responsibility | Source |
| --- | --- |
| Names, grammar, payloads, references and mutation semantics | [Canonical Markdown](../spec/canonical-markdown.md) |
| Result formats and errors | [Public responses](../spec/public-responses.md) |
| Strict validation | [Request validation](../spec/request-validation.md), [internal schema](../spec/request-validation.schema.json) |
| Portable traffic protection | [Security contract](../spec/security.md) |
| Guidance, limits, tooling and parser decision | [Standing technical decisions](#standing-technical-decisions) |
| Tool registration and default rule schema | [Schemas](../schemas/) |
| Consumer-facing guidance | [Search guide](../guides/search-guide.md), [writing guide](../guides/write-guide.md) |
| Verification | [Acceptance fixtures](../tests/fixtures/contract-cases.md), [request/rule tests](../tests/unit/schema-validation.test.mjs) |

## Current implementation

The single application composition root is `PmcpApplication`, with `NodeHttpListener` and one stateless `McpEndpoint`. The official SDK owns MCP protocol handling. The five tool definitions and request validators are shared. OAuth read/write scopes govern the entire repository; there are no item or collection permissions.

One KnowledgeStore owns reading, searching and writing. Knowledge parsing, exact reference resolution, immutable mutation planning, transactional publication, retrieval, bounded search and all five tool handlers are implemented and tested locally. The durable schema is [knowledge-v1.sql](../src/storage/knowledge-v1.sql). The local SQLite knowledge adapter is test-only; the remote transaction adapter uses the pinned official Turso serverless SDK for the new Turso Database engine. The Cloudflare production entry point is worker.ts; pmcp.ts is the local Node acceptance host. The dedicated Turso database has passed the manual functional acceptance workflow. KnowledgeSchema initializes only an empty database and verifies existing schema definitions by exact SQL token equivalence, ignoring only insignificant whitespace; structural differences prevent startup through PmcpApplication.create and PmcpApplication.listen. Never automatically migrate, repair or alter an existing schema. Structural migrations require explicit user approval.

Security uses one bounded in-memory rate limiter, a single in-process concurrency limiter, and sanitized rate-limited diagnostic output on stderr. No production local database. No security data in Turso. The SDK request handler tracks pending work through teardown.

Run `pnpm install --frozen-lockfile`, `pnpm audit --audit-level high` and `pnpm test` (or `pnpm test:unit` and `pnpm test:integration`). Unit tests (`tests/unit/`) run in process; integration tests (`tests/integration/`) start child processes, local sockets or temporary git repositories. Shared helpers and fixtures are in `tests/helpers/` and `tests/fixtures/`. Architecture tests verify literal relative imports across the production entry point, source and tests (including type imports), exported classes and observed runtime import cycles, not static typing or a complete method call graph.

## Markdown parsing

Markdown parsing uses mdast-util-from-markdown (micromark-backed CommonMark AST); preserve raw payload bytes via source positions. PMCP defines only its domain syntax, not a new Markdown parser.

# Standing technical decisions

Moved verbatim from the former operational contract (2026-12-04). Implementation history for storage and runtime is in [records/storage-and-runtime-2026-11.md](records/storage-and-runtime-2026-11.md).

## Guides
The writing guide is informational. Consumers should consult write_guide before writing and fetch it again if its instructions are unavailable. Both guide tools require OAuth; search_guide requires pmcp:read and write_guide requires pmcp:write. No guide tracking, proof, credential fingerprint, prerequisite or forced retry. Every write must independently satisfy authorization, strict validation and atomic publication.

## Budgets
Successful read: default 16,384 UTF-8 bytes; allowed requested range 1,024–65,536. Search default 10, max 50 results. Guides each at most 4,096 bytes. Context payload 4,096, section/rule payload 2,048 (validated rule JSON). Errors have a separate bounded budget sufficient for actionable recovery. No silent truncation of resolved knowledge. Remaining aggregate input, control response, schema resource and rate limits must be set before server deployment.

## Engineering and supply chain
Node.js 26.13.1 LTS and pnpm 12.24.0 are pinned initial stable toolchain versions, verified 2026-11-29 (nodejs.org/en/download and pnpm.io/blog/releases/12.24.0). Upgrade explicitly to current stable releases; package age policy applies to workspace dependencies, not the explicitly requested current Node/pnpm toolchain. One ESM application named pmcp, one root package.json, one pnpm workspace, one lockfile; source modules are directories, not packages. ESM TypeScript, classes and methods using ES6+; one exported class per implementation file. Types may be exported separately. Single responsibility, short directed dependencies, no cycles, no service locator or barrel-induced cycles; prefer composition over inheritance. Core must not depend on storage or transport. Execute erasable TypeScript directly in Node.js 26+ with native type stripping and explicit .ts imports; no separately installed TypeScript compiler, tsc, ts-node, tsx or transpiler. Native execution is not static type checking. Use native Node test runner through pnpm; avoid redundant frameworks. Dependencies must be registry releases at least 14,400 minutes old, including transitive dependencies; no age exclusions or missing publication timestamps. Do not trust a lockfile to bypass policy. No unapproved dependency build scripts. Audit full workspace dependency tree, including development dependencies, with pnpm audit --audit-level high; fail on high/critical findings or audit failure, no ignore settings or continue-on-error. Commit generated pnpm-lock.yaml and use frozen installs. Use only pnpm, including for tool execution. Bootstrap pnpm from its pinned official native release with verified SHA-256, without invoking another package manager (including indirectly through setup actions). The dedicated PMCP dependency update workflow is the only automated lockfile generation exception, as specified in [directives](directives.md#engineering-rules); normal CI requires a tracked lockfile and frozen installation exclusively. Never fabricate dependency resolutions.

## MCP SDK decision
Use official @modelcontextprotocol/server 2.4.0. The SDK owns MCP protocol and web-standard Streamable HTTP; do not write protocol or JSON-RPC code. Use its low-level Server handler registration to expose the five exact ToolCatalog schemas and keep PMCP's existing public/strict schema validation and Markdown error contract (the high-level registry can reject arguments with its own error text before PMCP sees them). Return a single MCP text content block containing exact Markdown, no structuredContent or output schema. A direct HTTP knowledge API would use text/markdown, but it is design-only ([transport status](#public-boundary)); MCP transport itself is JSON-RPC, not raw Markdown. No production mount until authentication and host/origin validation are wired; request-scoped handlers and guide state require explicit integration. @cfworker/json-schema remains the runtime validator for request and rule schemas.

## Markdown library decision
Use mdast-util-from-markdown (2.1.0, published 2026-10-03), backed by micromark. CommonMark AST positions permit source slicing without altering whitespace and fenced content. Compared with remark-parse/unified, it avoids an unnecessary plugin-processing layer; compared with HTML-oriented parsers, it exposes syntax tree boundaries directly. Reference: https://github.com/syntax-tree/mdast-util-from-markdown ; https://github.com/remarkjs/remark/tree/main/packages/remark-parse . Registry resolution and audit remain mandatory. PMCP only implements its domain grammar on top of the library, not Markdown parsing. Do not regenerate raw payloads from AST serialization. Use explicit PMCP serializer delimiters and verify exact round trips. Initial parser milestone: structural boundary and replacement safeguards, not full server semantics. Subsequent work: complete lexical parsing and serialization, revision-aware resolution, atomic writes, persistence, authorization and transports.
