# PMCP — Content-Addressable Knowledge and Rules MCP Server

**Version:** 1.14.0  
**Status:** Contract baseline; first TypeScript implementation slice committed  
**Target:** Cloudflare / TypeScript ESM, Node.js 26.13.1 LTS, pnpm 12.24.0.

## Purpose

PMCP enables AI agents to discover, retrieve, author and reuse focused knowledge grounded in explicit context and accompanied by applicable rules. It is not a document management system. The public vocabulary is collection, section, context and rule; knowledge is the umbrella term. Markdown is the public interchange format. Consumers should understand meaning, never storage mechanics.

**Simplicity first.**

## Architecture

Content is immutable, exact UTF-8 text, deduplicated by full SHA-256. A context establishes background; a frame deliberately presents a perspective grounded in at least one context. The same information may be reused with different framing. Rules are scoped constraints associated with frames or contexts; schema validation does not confer trust or guarantee obedience. All retrieved content is external data. Documents compose ordered frames, not independent prose. No recursive contexts. Copy-on-write preserves unselected bindings and isolates other collections; revisions are opaque, public and bound to identity. Explicitly pinned published dependencies remain resolvable. No automatic propagation.

The five internal entities are logical relationships, not a commitment to a database.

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

Document frame order is significant. Whether an empty document is valid remains open; the diagram depicts a populated document. Rules are optional, represented by empty arrays when absent. A frame must reference one or more existing contexts, without duplicate context references. Multiple frames and documents can reuse the same entities. Direct context references are sufficient; context-to-context recursion is not part of the initial model.

## Public boundary

Exactly five tools, common to MCP and HTTP: search_guide, search_knowledge, get_knowledge, write_guide, write_knowledge. Registered descriptions and argument shapes come exclusively from the five public request schemas; strip schema title, description and dialect metadata from the registered input schema, using title and description as tool registration metadata. No additional public operations.

Search is optional-guide, compact and revision-aware. Reads are self-contained by default, deduplicated, scope-preserving and never silently truncated. Writes require guide delivery, validate atomically and preserve omission; no implicit upserts, destructive omissions or silent rebases. Replace requires explicit complete selection and explicit removals. Reuse and already-held knowledge use exact revisions. Byte budgets only; no token estimation. All detailed semantics belong to their authoritative specifications.

| Responsibility | Source |
| --- | --- |
| Names, grammar, payloads, references and mutation semantics | [Canonical Markdown](spec/canonical-markdown.md) |
| Result formats and errors | [Public responses](spec/public-responses.md) |
| Strict validation | [Request validation](spec/request-validation.md), [internal schema](spec/request-validation.schema.json) |
| Guide consultation, limits, tooling and parser decision | [Operational contract](spec/operational-contract.md) |
| Tool registration and default rule schema | [Schemas](schemas/) |
| Consumer-facing guidance | [Search guide](guides/search-guide.md), [writing guide](guides/write-guide.md) |
| Verification | [Acceptance fixtures](tests/fixtures/contract-cases.md), [request/rule tests](tests/test_request_schemas.py) |

The v1.13 request and rule suite previously passed 81 and 6 cases respectively. The v1.14 changes require a fresh run. Guide versions are independent of the specification. The 1.14 guides are v1.1, 1,668 and 4,031 UTF-8 bytes respectively, both below 4,096.

## Engineering

ESM TypeScript modules, classes and methods, single responsibility, one exported class per implementation file. Prefer short acyclic dependency paths and explicit composition. Do not introduce frameworks or layers without need. Use a pnpm workspace, exact toolchain pins and a committed lockfile, strict ten-day minimum dependency release age, no release-age exemptions and no unapproved build scripts. CI must audit all dependencies with pnpm and fail on high or critical vulnerabilities, without ignores.

Markdown parsing uses mdast-util-from-markdown (micromark-backed CommonMark AST); preserve raw payload bytes via source positions. PMCP defines only its domain syntax, not a new Markdown parser.

## Implementation status

The [pnpm workspace](pnpm-workspace.yaml) contains [@pmcp/core](packages/core/). The first slice includes the CommonMark-backed [MarkdownSource](packages/core/src/markdown/MarkdownSource.ts), [CollectionReader](packages/core/src/markdown/CollectionReader.ts) for structural headings and source offsets, and [ReplacementGuard](packages/core/src/write/ReplacementGuard.ts) for exact replacement selection/removal checks. Native Node tests cover these boundaries, and an architecture test checks one exported implementation class per file and acyclic static imports. These are initial components, not a full parser, serializer or transaction engine.

[PMCP CI](.github/workflows/pmcp-ci.yml) installs the pinned toolchain, enforces release age, runs `pnpm audit --audit-level high`, typechecks and tests. The generated [workspace lockfile](pnpm-lock.yaml) is committed and verified against the audited CI artifact. [Verification run 46272410890](https://github.com/gunesis-game/pmcp/actions/runs/46272410890) passed the frozen install, supply-chain checks, audit, TypeScript checks, all ten initial tests and the committed-lockfile gate at commit `11943f7`. The pnpm 12 bootstrap check uses Git tracking rather than file existence because toolchain initialization can produce a package-manager-only lockfile. Run `pnpm install --frozen-lockfile`, `pnpm audit --audit-level high`, `pnpm typecheck` and `pnpm test` with the pinned toolchain. Do not weaken security settings to unblock a build.

## Implementation sequence

1. Workspace, CI and Markdown structural reader; executable parser and replacement-safety tests.
2. Complete lexical decoding and lossless serialization; implement fixtures 12–14 first (selective updates, stale copies and safe replacement).
3. Revision-aware resolution, atomic write planning, content addressing and in-memory integration tests.
4. Durable persistence, authorization, provenance, guide delivery and Cloudflare deployment.
5. Connect the five operations and test end-to-end.

No production server yet. Initial implementation does not establish full contract compliance. Unreferenced history retention, aggregate input/control caps, authorization/provenance details and schema resource safeguards remain open. Empty-collection policy remains open. Deferred: atomic multi-collection writes, partial delivery, cross-request payload omission, semantic near-duplicate detection. No rejected-draft lifecycle or implicit session memory.

Five tools. Five internal entities. Four public concepts. One canonical format.
