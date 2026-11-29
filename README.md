# PMCP — Content-Addressable Knowledge and Rules MCP Server

**Version:** 1.14.0  
**Status:** Contract baseline; first TypeScript implementation slice committed  
**Target:** Single-instance Node.js runtime / TypeScript ESM, Node.js 26.13.1 LTS, pnpm 12.24.0.

## Purpose

PMCP enables AI agents to discover, retrieve, author and reuse focused knowledge grounded in explicit context and accompanied by applicable rules. It is not a document management system. The public vocabulary is collection, section, context and rule; knowledge is the umbrella term. Markdown is the public interchange format. Consumers should understand meaning, never storage mechanics.

**Simplicity first.**

## Architecture

Content is immutable, exact UTF-8 text, deduplicated by full SHA-256. A context establishes background; a frame deliberately presents a perspective grounded in at least one context. The same information may be reused with different framing. Rules are scoped constraints associated with frames or contexts; schema validation does not confer trust or guarantee obedience. All retrieved content is external data. Documents compose ordered frames, not independent prose. No recursive contexts. Copy-on-write preserves unselected bindings and isolates other collections; revisions are opaque, public and bound to identity. Explicitly pinned published dependencies remain resolvable. No automatic propagation.

The five internal entities are logical relationships. The approved durable backend is one Turso Cloud database named `pmcp`; keep the core independent of its storage adapter.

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
| Portable traffic protection | [Security contract](spec/security.md) |
| Guide consultation, limits, tooling and parser decision | [Operational contract](spec/operational-contract.md) |
| Tool registration and default rule schema | [Schemas](schemas/) |
| Consumer-facing guidance | [Search guide](guides/search-guide.md), [writing guide](guides/write-guide.md) |
| Verification | [Acceptance fixtures](tests/fixtures/contract-cases.md), [request/rule tests](tests/schema-validation.test.mjs) |

The native v1.14 request/rule suite passed 82 request cases and six default-rule cases in CI. Guide versions are independent of the specification. The 1.14 guides are v1.1, 1,668 and 4,031 UTF-8 bytes respectively, both below 4,096.

## Engineering

- **One shared knowledge repository.** All authenticated callers with `pmcp:read` may read and search every collection, document, section, context, rule and revision. All callers with `pmcp:write` may create or mutate any collection subject to guide delivery, validation and revision safeguards. Neither scope implies the other. NEVER introduce collection-, document-, item- or content-level access control, users, principals, credentials, security records or ACLs in Turso. OAuth alone governs repository access; security and telemetry remain ephemeral and separate.

The following engineering rules are mandatory, not optional preferences:

- NEVER create scheduled workflows, cron triggers, or other recurring jobs unless explicitly requested by the user. Use event-driven or manual triggers by default.

- Always use GitHub MCP first for repository inspection, changes, commits and CI verification. Work exclusively on the `main` branch and commit directly to `main`. Do not create or use feature, preparation or temporary branches, and do not use pull requests as the implementation workflow. Commit related changes atomically except for the explicitly authorized two-stage dependency update workflow; never bypass security checks.
- Simplicity first: ONE application, ONE HTTP listener, ONE stateless MCP SDK handling path and ONE public tool catalog. Implement mandatory protocol requirements using the official SDK. NEVER add optional MCP session registries, parallel protocol implementations or speculative compatibility modes. Guide delivery is bound to verified OAuth credentials, not sessions.

- One modular application named `pmcp`, one root `package.json`, one `pnpm-workspace.yaml`, one committed `pnpm-lock.yaml`. Modules are source directories, never separate packages.
- Use the latest stable Node.js 26+ and pnpm 12+ with exact reproducible toolchain pins. Use pnpm exclusively for dependency management and project commands; never invoke npm, npx, yarn, or alternative package managers, even to bootstrap pnpm or indirectly through setup actions. Bootstrap the official native pnpm release with a verified checksum.
- Execute TypeScript directly using Node.js native type stripping. Do not install TypeScript, tsc, ts-node, tsx, transpilers or a separate compiler toolchain. Use erasable TypeScript syntax, explicit `.ts` imports and `import type` where needed. Native execution does not perform static type checking; do not claim otherwise. Use native Node tests through pnpm.
- Use the official MCP SDK for protocol, JSON-RPC and transport. Never implement them independently. Public knowledge remains Markdown: write arguments carry a Markdown string, MCP results carry one text content block, and the separate direct HTTP API remains text/markdown.
- All knowledge and tool discovery are private by default. Use standard MCP OAuth authorization, external configurable issuer, audience-bound access tokens, independent repository-wide read/write scopes. Never expose knowledge through search, historical revisions, dependency traversal or errors without authorization.
- **Turso Free tier is mandatory.** Use one dedicated durable Turso database named `pmcp` on the existing free account. Never enable paid overages, upgrade plans, add paid services or provision additional databases without explicit user approval. Account-wide quotas are shared with other databases; minimize storage, rows read and rows written. Use indexed, bounded queries, immutable SHA-256 content deduplication and no-op writes for unchanged knowledge. No embedded replicas, synchronization, ORM, extra caching infrastructure or scheduled database jobs initially. Fail gracefully on exhausted quotas; never silently delete published knowledge or reachable revisions to save space.
- Rate limiting is mandatory inside PMCP, independent of hosting provider. All public transports share the same policy and trusted identity-based counters. No provider-specific security service may be required for correctness. Initial deployment is one Node process using local SQLite for temporary rate-limit and guide-delivery state and in-memory live concurrency slots. Disk may be ephemeral; loss resets rate limits and guide proof, never grants authorization. Fail closed on storage errors. Durable knowledge must be stored separately; no security or user records in Turso. No Redis or distributed infrastructure unless an actual multi-instance requirement is approved.
- ESM modules, ES6+ classes and methods, single responsibility and exactly one exported implementation class per file; type-only files are permitted. Prefer explicit composition, short directed dependencies and no circular imports, service locators, re-export barrels or speculative layers. Keep method call paths simple and reviewable, not a spider web.
- Dependencies must be at least ten days old (including transitives), with no age exemptions or missing publication timestamps, no unapproved build scripts and no lockfile trust bypass.
- **PMCP dependency update** is the only automated lockfile-generation workflow. It runs on changes to root `package.json` on `main` (or manual retry on `main`), uses pinned pnpm with `pnpm install --no-frozen-lockfile --ignore-scripts`, requires `pnpm audit --audit-level info` to pass with no known vulnerabilities at any severity, verifies frozen installation, and commits only the resulting `pnpm-lock.yaml` directly to `main`. No audit exclusions, registry-error bypasses or forced pushes. A dedicated `PMCP_LOCKFILE_TOKEN` secret is available only to the commit step. If the lockfile is unchanged, an empty audited commit triggers normal CI. Normal CI uses frozen installation only, never generates or repairs a lockfile, and fails on dependency-file changes. Every push to main, including empty audited commits, triggers normal CI without path filters. Manifest changes may trigger CI before the audited lockfile commit; frozen installation must fail closed if the lockfile is stale. The subsequent audited commit triggers normal CI again.
- Every application workflow must call the shared reusable job **cleanup git workflow history** (`.github/workflows/cleanup-git-workflow-history.yml`) as its final job, with `needs` covering all application jobs and `if: always()` on trusted main runs. Give only that job `actions: write`; never elevate build/test jobs. Add each application workflow name to the cleanup workflow's completion trigger; cancelled runs and untrusted pull requests are covered by that independent trigger. Repository-wide retention is the four newest completed application workflow runs with success or failure combined, ordered by creation time; delete all other completed runs regardless of workflow or branch, including cancelled, skipped, neutral, stale and timed-out runs. Never delete queued or running runs. Standalone cleanup runs do not count toward the four and are removed on a subsequent sweep. GitHub deletes whole workflow runs, including their job logs and artifacts, not individual jobs. The cleanup workflow must not call itself or trigger recursively.
- CI must run `pnpm audit --audit-level high` over all dependencies, including development dependencies. High or critical vulnerabilities and audit failures block CI; no ignores or bypasses.


Markdown parsing uses mdast-util-from-markdown (micromark-backed CommonMark AST); preserve raw payload bytes via source positions. PMCP defines only its domain syntax, not a new Markdown parser.

## Implementation status

PMCP is one ESM application, named `pmcp`, with one root manifest, one pnpm workspace and one committed lockfile. Source modules live under [src/](src/) and tests under [tests/](tests/); modules are not separate packages. The first slice contains MarkdownSource, CollectionReader and ReplacementGuard. Native Node tests cover these boundaries and enforce class and static-import architecture conventions. These are initial components, not a complete parser or transaction engine.

Use only pnpm for dependency management and script execution. Never use other package managers or their bootstrap commands. CI installs the official pinned native pnpm binary with a verified SHA-256 digest, requires the committed lockfile and runs frozen installation, audit and native Node tests. The dedicated dependency update workflow generates and audits the lockfile before committing it to main. Normal CI never generates or repairs a lockfile. Run `pnpm install --frozen-lockfile`, `pnpm audit --audit-level high` and `pnpm test`. The native-only baseline and schema-validation integration passed CI. The official SDK adapter uses the SDK's low-level Server and createMcpHandler to preserve PMCP's exact registered JSON Schemas and actionable Markdown errors without duplicating validation. The SDK handles protocol and transport. The adapter is not a deployed service; deployment authentication configuration, consultation state, durable persistence and direct HTTP routes remain to be implemented. Architecture checks cover runtime exports and observed internal runtime imports, not static type checking or a complete method call DAG.

## Implementation sequence

Internet-facing security must be completed before deployment. The portable rate limiter, bounded in-memory counter store, ingress gate and mandatory MCP ingress and principal/operation quotas, host/origin checks and a 256 KiB SDK request limit are implemented; portable concurrency admission, standard OAuth discovery, JWT verification, mandatory online token introspection and independent read/write scope gates are implemented. Provider integration, trusted peer extraction, direct HTTP integration, deployment wiring and production deadlines remain pending. SqliteRateLimitStore provides atomic local file-backed quotas; MemoryConcurrencyStore tracks live work in the sole process. No separate security database service. SqliteGuideDeliveryStore and GuideConsultation implement temporary writing-guide proof and fail-closed delivery policy. ToolBoundary requires a verified consultation scope for both write tools and owns guide delivery. OAuthGate identifies credentials by a verified access-token fingerprint, not client ID. One stateless SDK handler supports both read and write operations; guide proof is bound to the verified credential, not a protocol session. Production wiring remains pending.

1. Workspace, CI and Markdown structural reader; executable parser and replacement-safety tests.
2. Complete lexical decoding and lossless serialization; implement fixtures 12–14 first (selective updates, stale copies and safe replacement).
3. Revision-aware resolution, atomic write planning, content addressing and in-memory integration tests.
4. Durable Turso Free-tier persistence, authorization, provenance, guide delivery and deployment on a Node runtime with writable ephemeral local disk.
5. Connect the five operations and test end-to-end.

No production server yet. Initial implementation does not establish full contract compliance. Unreferenced history retention, aggregate input/control caps, authorization/provenance details and schema resource safeguards remain open. Empty-collection policy remains open. Deferred: atomic multi-collection writes, partial delivery, cross-request payload omission, semantic near-duplicate detection. No rejected-draft lifecycle or implicit session memory.

Five tools. Five internal entities. Four public concepts. One canonical format.

## Dependency workflow credentials

Create a fine-grained personal access token restricted to `gunesis-game/pmcp` with repository Contents: Read and write (Metadata: Read is implicit). Add it under Settings → Secrets and variables → Actions as `PMCP_LOCKFILE_TOKEN`. Use a short expiry and rotate it. A GitHub App installation token can replace the PAT with appropriate integration changes. The default GITHUB_TOKEN cannot trigger normal push-based CI. Do not paste tokens into repository files or chat. Main branch protection must permit the authorized token to push without force; do not weaken other protection rules. To retry after a failed audit or concurrent main update, use Actions → PMCP dependency update → Run workflow on main. Dependency changes are not accepted for deployment until the audited lockfile commit passes normal CI.

## Temporary telemetry

Store security diagnostics in a separate ephemeral local SQLite file, `data/telemetry.sqlite`, using native node:sqlite. Keep the newest 10,000 events by default; prune on insert. No secrets, request bodies, knowledge or identifying network/session data. No scheduled cleanup, external export or observation interface. Telemetry is best effort and must never weaken security enforcement. Configure SqliteTelemetryStore at deployment; disk loss may erase logs. Durable audit history is not promised.

Tool execution uses a configurable cooperative 10-second deadline and request cancellation signal. Concurrency remains occupied until work settles; late results are suppressed. Hard CPU preemption, full ingress deadlines and cancellation-safe knowledge transactions remain pending.

Custom rule schemas pass a conservative bounded admission profile before external validation. No remote/dynamic references, recursion, user regular expressions or unsupported keywords. The initial supported subset is documented in spec/security.md; full dialect support and hard CPU isolation are not claimed.

Strict rule JSON decoding rejects duplicate decoded keys, lossy numeric values and invalid Unicode. Deterministic compact serialization sorts object keys and preserves array order. Native JSON.parse owns JSON syntax; the safety preflight does not replace the parser. Rule Markdown extraction remains pending.

Initial item lexical decoding uses CollectionReader and CommonMark source offsets, with exact literal payload wrappers, metadata checks and strict default/inline rule decoding. Pinned schema validation, association resolution, full serializer, operation-specific checks and end-to-end writes remain pending.

CollectionWriter serializes one lexical collection with canonical headings and metadata, readable plain information where lossless, literal wrappers otherwise, and canonical rule JSON. It verifies lexical identity by reading its output. This is not yet resolved knowledge assembly or a persisted no-op guarantee. Reference resolution, revision management and content addressing remain pending.

## Approved durable knowledge storage

Use one remote Turso Cloud database `pmcp` as the authoritative store for Content, Rule, Context, Frame, Document, revision history and associations only. Security state (`data/security.sqlite`) and telemetry (`data/telemetry.sqlite`) remain separate native SQLite files on ephemeral local disk; neither consumes Turso quota. Live concurrency remains in process memory. Use the official Turso client compatible with the actual provisioned engine, parameterized SQL, explicit atomic transactions and deployment secrets `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Never commit or log credentials. SDK selection, publication-age verification, dependency audit, schema design, quota budgets, migrations and production wiring are pending. Do not provision or upgrade anything automatically. The free account's actual current limits and remaining shared capacity must be checked before deployment; no guarantee of free operation from software alone. See [operational contract](spec/operational-contract.md).

Core storage implementation begins with the five readonly logical entity interfaces, native SHA-256 ContentAddress, and the initial [durable SQL schema](src/storage/knowledge-v1.sql). Public revisions and exact association pins remain distinct from shared internal entities. Local native SQLite tests exercise the schema without contacting Turso. Migration/client integration, atomic mutation planning, authorization enforcement and production quota budgets remain pending; the SQL schema alone does not enforce all domain invariants.

ReferenceResolver implements authorized exact/current public reference lookup, omission-preserving associations, explicit drift conflicts and planned forward-reference selection. It uses transaction-bound callbacks; classification of unchanged revisions, copy-on-write mutation planning and real durable lookup are pending. No Turso usage in unit tests.

MutationPlanner now produces proposed immutable changes and collection composition without storage writes. Unchanged definitions retain existing revisions, omitted associations preserve exact pins, and explicit removals/replacements are checked. Publication, durable transactional rechecks, provenance, usage acknowledgements and quota accounting remain pending.

KnowledgeStore now integrates mutation planning and immutable SQL publication in one transaction, with repository-wide OAuth scope checks, exact content deduplication and compare-and-set head updates. Local in-memory SQLite integration tests verify rollback and zero SQL row writes for unchanged submissions. The local adapter is test-only; remote Turso integration remains pending. Any authenticated writer may create a collection atomically. No account or remote database changes.

TursoKnowledgeDatabase provides the initial remote interactive transaction adapter boundary; BoundedKnowledgeDatabase provides operation-local statement, returned/affected row and serialized byte limits. Tests use fake remote clients and local SQLite. Concrete SDK selection awaits the database engine; production wiring, actual Turso compatibility, quota enforcement and account-wide budget verification remain pending. These local budgets are not a guarantee of free billing.

KnowledgeReadStore and KnowledgeReader implement authorized exact/current retrieval and canonical Markdown assembly, including transitive dependency resolution, explicit known declarations, historical collection snapshots, overview and successful-response byte limits. Local integration tests exercise persisted read-to-write no-op and repository-wide scope enforcement. Public tool wiring, search, batch-wide deduplication and remote optimization remain pending.

KnowledgeSearchStore adds bounded scope-gated current discovery, literal substring matching, exact/current usage matching, authorized association snippets and ephemeral principal-bound cursors. Indexed membership queries are implemented; full-text indexing, direct reverse-index usage queries, collection usage results, exact resolved sizes and public tool wiring remain pending. Tests run locally without Turso consumption.

KnowledgeTools connects all five public operations through ToolBoundary and GuideConsultation, with one bounded database adapter and shared ephemeral search cursor store. Integration tests exercise guide consultation, creation, discovery, retrieval and unchanged writes across independent repository-wide OAuth scopes. Public error mapping is initial; production listener, actual Turso SDK, fork acknowledgements and remaining contract details are pending.

## Application composition and deployment configuration

`PmcpApplication` composes the real five-tool handlers, OAuth gate, online introspection, shared rate/concurrency policy, credential-bound guide consultation, and separate ephemeral SQLite security and telemetry files. It accepts a trusted host-supplied peer identity and a knowledge database adapter. It is not a public listener. `DeploymentConfig` reads explicit environment configuration: `PMCP_RESOURCE_URL` (HTTPS, /mcp), `PMCP_OAUTH_ISSUER`, `PMCP_OAUTH_JWKS_URL`, `PMCP_OAUTH_INTROSPECTION_URL`, `PMCP_OAUTH_INTROSPECTION_CLIENT_ID`, `PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET`, `PMCP_DATA_DIRECTORY`, optional comma-separated `PMCP_ALLOWED_ORIGINS`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and `PMCP_FREE_TIER_VERIFIED=true` only after actual provider limits and billing settings are verified. Do not store secrets in source. Require process umask 077 and a private local directory. The operator flag is an explicit prerequisite, not proof of provider billing enforcement. The concrete official client, host listener, live MCP compatibility and direct HTTP and live deployment verification remain pending. No local knowledge fallback; the in-memory adapter is test-only. Turso remains exclusively knowledge storage.

`NodeHttpListener` is the native HTTP host adapter. It binds IPv4 loopback only, behind an explicitly trusted HTTPS reverse proxy; never expose it directly to the internet. Preserve the configured public Host header. Forwarded peer headers are discarded, so all proxied requests share the actual socket peer ingress quota; client-specific trusted proxy identity is not yet implemented. Bounds: 16 KiB headers, 256 KiB body, 256 concurrent exchanges/connections, 1 MiB buffered response, five-second header and ten-second inbound body deadlines. Close stops admission and waits for dispatched operations and SDK request teardown before closing local stores. No automatic process signals or forced transaction termination yet. A real production executable still requires the selected official Turso SDK, account verification and host configuration. No local knowledge fallback.
