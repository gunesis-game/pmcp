# PMCP — Content-Addressable Knowledge and Rules MCP Server

**Version:** See the `version` field in [package.json](package.json), the sole authoritative application version.  

**Approved build versioning policy (implementation committed; end-to-end acceptance pending):** Automatically increment the package patch version for qualifying application changes, commit the version directly to `main` before the authoritative CI/build, and use that exact committed version for the uploaded Worker. Documentation-only Markdown changes must neither trigger CI or Worker builds nor increment the application version. Application-specific Markdown consumed or bundled by PMCP is an application input and qualifies for CI, builds and patch increments. Test-only fixtures may trigger validation without advancing the application version. Retries must not cause duplicate increments; a successful retry may complete an increment that has not yet occurred. Automated version-only commits trigger authoritative validation without another increment. Prevent recursive workflows, concurrent increments and stale builds from becoming release candidates. Preserve the audited lockfile workflow, pinned toolchain, upload-only deployment boundary and separate production activation approval. Do not qualify a release candidate until these interactions are verified end to end; no new infrastructure or broader credentials are implicitly authorized.
**Status:** Core implementation and local security acceptance passed; live Turso functional and uncertain-commit acceptance and scoped live Cloudflare MCP connection acceptance recorded. Production knowledge operations remain disabled pending mandatory live revocation/rejection, remaining OAuth interoperability qualification and explicit activation.  
**Target:** Cloudflare Workers Free, Cloudflare-native OAuth (Access Managed OAuth; live revocation acceptance pending), and existing Turso Free; one deployed stateless application with instance-local safeguards. Node.js 26.13.1 and pnpm 12.24.0 remain the pinned development and acceptance toolchain.

## Provider non-contact and independent blocker resolution (mandatory)

Cloudflare and Turso are not to be contacted for enquiries, clarification, support, tickets, emails, forum posts, or other direct or indirect requests for assistance on PMCP. Do not propose provider correspondence as the next step or make progress dependent on a provider reply. Public documentation, standards, published source code, existing public discussions and already-authorized read-only evidence may be researched independently; this is not authorization for live operations or account changes.

When blocked, conduct extensive, targeted independent research, building on recorded evidence rather than repeating exhausted investigations. Record sources, findings, limitations and remaining uncertainty. If research does not establish a compliant solution, actively explore and compare alternatives, prioritizing existing approved architecture, Free-tier resources and the simplest supported approach. Evaluate alternatives against all binding security, functional and operational requirements. Alternative investigations must be limited to approaches with no significant impact on existing infrastructure or architecture. Cloudflare and Turso are fixed providers; switching, replacing or adding providers is not an option for recovery alternatives. Do not conduct alternative-provider selection or qualification. Restrict alternatives to supported mechanisms within the existing Cloudflare and Turso architecture. Preserve the single stateless application, Cloudflare hosting and provider-managed authentication, and Turso as knowledge-only storage. Do not pursue self-hosted authorization servers, additional persistent authorization state, additional databases or stateful services as recovery alternatives. If no low-impact compliant alternative is established, record the blocker rather than expanding architectural scope. Research and evaluation do not authorize implementation of a changed architecture, provider, infrastructure, paid resource or security contract; obtain explicit operator approval for any such change. If no compliant alternative is established, document the blocker and evidence without weakening requirements or inventing acceptance.

This operator direction applies to all PMCP work, including issue #5. [Phase 86](spec/operational-contract.md#phase-86-binding-operator-approved-single-principal-oauth-revocation-rescoping--2026-12-03) narrowly supersedes Phase 76 for live OAuth revocation acceptance, and only while PMCP has a single principal:
- grant identification is suspended;
- unknown-grant recovery is replaced by a bounded ambiguous-issuance exception;
- grant-specific revocation is replaced by demonstrated application-scoped containment;
- exact original access and refresh credential rejection remains mandatory.

The original Phase 76 criteria stay historically unmet, not passed. They are reinstated before any additional principal is added or PMCP is shared. Preserve both production activation gates and `PMCP_FREE_TIER_VERIFIED=false` until separately authorized activation. No blind retries, unauthorized live tests or provider contact. Accepted decisions remain binding.

## Production OAuth direction — Cloudflare first (mandatory)

**Cloudflare-native OAuth is the approved production authorization direction. Cloudflare Access Managed OAuth is the primary candidate to investigate and validate for PMCP.** Cloudflare Workers Free remains the fixed hosting target and the existing Turso Free database remains the sole durable knowledge store.

- Complete a focused evaluation of Cloudflare Access Managed OAuth within the fixed Cloudflare and Turso provider boundary. Verify actual MCP client interoperability, audience/resource binding, independent repository-wide `pmcp:read` and `pmcp:write` authorization, token authenticity, online revocation/status enforcement, fail-closed behavior, and enforceable zero-cost operation.
- The Cloudflare-native authentication adaptation and identity-based permissions are explicitly approved (see the decision below). The existing RFC 9068 JWT, JWKS and RFC 7662 introspection implementation remains the tested baseline until the replacement is verified. If Cloudflare uses a different token profile or verification mechanism, document the concrete incompatibility and assess whether equivalent security guarantees can be achieved using supported Cloudflare capabilities. Obtain explicit user approval before changing the contract or implementation; never silently weaken authorization.
- Cloudflare Workers OAuth Provider is not an approved self-hosted authorization server. Do not introduce an authorization server, KV, D1, Durable Objects, extra persistence, paid services or additional infrastructure without explicit approval.
- WorkOS is permanently excluded. Provider selection is closed: do not investigate, prioritize or integrate alternative providers as a recovery path. Cloudflare and Turso remain fixed.
- Cloudflare OAuth is the approved direction, not a claim of completed compatibility, provisioning or live acceptance. No account changes, expenditure or deployment without explicit authorization.

### Approved Cloudflare authorization model — 2026-11-30

The user explicitly approves independent identity-based repository-wide read/write permissions in place of client-specific OAuth scope grants for Cloudflare Access Managed OAuth. All clients acting as the same verified identity inherit its assigned PMCP permissions; this is an accepted change in delegation semantics, not equivalent client-specific scopes. Read and write remain independent; an unassigned identity has neither permission. Use trusted deployment configuration keyed by the stable verified Cloudflare issuer/subject identity, never caller-supplied identity or unverified headers. No user or authorization records in Turso, no additional persistence, no self-hosted authorization server. Preserve the existing internal pmcp:read and pmcp:write permission identifiers and tool/store checks.

This authorizes implementation and local acceptance of the Cloudflare-native authentication adaptation, including replacement of RFC 9068 client-token verification and RFC 7662 introspection in the intended production path with supported Cloudflare edge authentication and signed Access assertion verification, conditional on establishing the required security guarantees. Verify trusted invocation, configured issuer and application audience, signature, expiry, stable subject, default denial and revocation enforcement. Do not equate refresh-time policy evaluation or JWT expiry with online revocation. Actual Managed OAuth token revocation behavior remains a mandatory live acceptance gate; no weakening of this requirement is approved. The existing generic verifier remains the tested baseline during implementation, not an approved alternative public production path. This decision supersedes earlier requirements for client-specific scopes and the previous pending-approval statements only for the approved Cloudflare integration. No deployment, paid service, account modification or additional infrastructure is authorized.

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

Document frame order is significant. Whether an empty document is valid remains open; the diagram depicts a populated document. Rules are optional, represented by empty arrays when absent. A frame must reference one or more existing contexts, without duplicate context references. Multiple frames and documents can reuse the same entities. Direct context references are sufficient; context-to-context recursion is not part of the initial model.

## Public boundary

Exactly five tools, common to MCP and HTTP: search_guide, search_knowledge, get_knowledge, write_guide, write_knowledge. Registered descriptions and argument shapes come exclusively from the five public request schemas; strip schema title, description and dialect metadata from the registered input schema, using title and description as tool registration metadata. No additional public operations.

Search is optional-guide, compact and revision-aware. Reads are self-contained by default, deduplicated, scope-preserving and never silently truncated. Writes validate atomically and preserve omission; no implicit upserts, destructive omissions or silent rebases. Replace requires explicit complete selection and explicit removals. Reuse and already-held knowledge use exact revisions. Byte budgets only; no token estimation. All detailed semantics belong to their authoritative specifications.

| Responsibility | Source |
| --- | --- |
| Names, grammar, payloads, references and mutation semantics | [Canonical Markdown](spec/canonical-markdown.md) |
| Result formats and errors | [Public responses](spec/public-responses.md) |
| Strict validation | [Request validation](spec/request-validation.md), [internal schema](spec/request-validation.schema.json) |
| Portable traffic protection | [Security contract](spec/security.md) |
| Guidance, limits, tooling and parser decision | [Operational contract](spec/operational-contract.md) |
| Tool registration and default rule schema | [Schemas](schemas/) |
| Consumer-facing guidance | [Search guide](guides/search-guide.md), [writing guide](guides/write-guide.md) |
| Verification | [Acceptance fixtures](tests/fixtures/contract-cases.md), [request/rule tests](tests/schema-validation.test.mjs) |


## Engineering

- **One shared knowledge repository.** All authenticated callers with `pmcp:read` may read and search every collection, document, section, context, rule and revision. All callers with `pmcp:write` may create or mutate any collection subject to validation and revision safeguards. Neither scope implies the other. NEVER introduce collection-, document-, item- or content-level access control, users, principals, credentials, security records or ACLs in Turso. Cloudflare OAuth authentication and independent PMCP permissions govern repository access; security and telemetry remain separate from Turso.

The following engineering rules are mandatory, not optional preferences:

- NEVER create scheduled workflows, cron triggers, or other recurring jobs unless explicitly requested by the user. Use event-driven or manual triggers by default.

- Always use GitHub MCP first for repository inspection, changes, commits and CI verification. Work exclusively on the `main` branch and commit directly to `main`. Do not create or use feature, preparation or temporary branches, and do not use pull requests as the implementation workflow. Commit related changes atomically except for the explicitly authorized two-stage dependency update workflow; never bypass security checks.
- NEVER implement speculative features, persistence, compatibility modes or infrastructure. Every addition must satisfy an explicitly approved requirement or a demonstrated mandatory protocol, security or data-integrity requirement. Do not add configuration flags that merely assert an external condition without enforcing it.
- **Balance simplicity with completeness.** NEVER oversimplify for the sake of fewer classes, files, lines of code or dependencies. Simplicity means the least complexity necessary to satisfy the approved requirements correctly, securely and reliably. Retain meaningful separation of responsibilities, necessary abstractions, validation, security controls, transactional integrity, resource bounds, error handling, diagnostics and tests wherever they serve a real requirement. Before removing or consolidating anything, establish its purpose, examine its callers and dependencies, assess the consequences and verify that required behavior and safeguards remain intact. Remove accidental complexity, not essential complexity. Neither speculative overengineering nor destructive simplification is acceptable.
- **Continuous cleanup and consolidation are mandatory within each implementation change, not a separate phase or deferred work item.** When introducing, replacing or modifying behavior (especially security), inspect the affected call paths, consolidate duplicated responsibilities and validation where appropriate, remove superseded implementations, unused imports, configuration, dependencies, tests and stale documentation, and update callers and regression coverage in the same coherent change. Do not accumulate parallel authentication paths, redundant wrappers, compatibility flags or dead code. Retain the existing verified protection until its replacement is integrated and tested; any necessary temporary coexistence must have a concrete transition purpose and end with the replacement, not become a permanent fallback. Preserve required security, protocol, integrity and resource protections; do not remove meaningful abstractions or reopen unrelated accepted components merely to reduce size. Follow the approved dependency-update process for any necessary dependency removal. Review the resulting change for redundancy and verify CI before considering the slice accepted.
- Simplicity first: ONE application, ONE HTTP listener, ONE stateless MCP SDK handling path and ONE public tool catalog. Implement mandatory protocol requirements using the official SDK. NEVER add optional MCP session registries, parallel protocol implementations or speculative compatibility modes. Guides are authenticated informational tools; never track guide delivery or make it a write prerequisite.

- One modular application named `pmcp`, one root `package.json`, one `pnpm-workspace.yaml`, one committed `pnpm-lock.yaml`. Modules are source directories, never separate packages.
- Use the latest stable Node.js 26+ and pnpm 12+ with exact reproducible toolchain pins. Use pnpm exclusively for dependency management and project commands; never invoke npm, npx, yarn, or alternative package managers, even to bootstrap pnpm or indirectly through setup actions. Bootstrap the official native pnpm release with a verified checksum.
- Execute TypeScript directly using Node.js native type stripping. Do not install TypeScript, tsc, ts-node, tsx, transpilers or a separate compiler toolchain. Use erasable TypeScript syntax, explicit `.ts` imports and `import type` where needed. Native execution does not perform static type checking; do not claim otherwise. Use native Node tests through pnpm.
- Use the official MCP SDK for protocol, JSON-RPC and transport. Never implement them independently. Public knowledge remains Markdown: write arguments carry a Markdown string, MCP results carry one text content block, and the separate direct HTTP API remains text/markdown.
- All knowledge and tool discovery are private by default. Use Cloudflare Access Managed OAuth in production with verified resource-bound authentication and independent repository-wide identity-based read/write permissions under the approved Cloudflare authorization model. Never expose knowledge through search, historical revisions, dependency traversal or errors without authorization.
- **Turso Free tier is mandatory.** Use one dedicated durable Turso database named `pmcp` on the existing free account. Never enable paid overages, upgrade plans, add paid services or provision additional databases without explicit user approval. Account-wide quotas are shared with other databases; minimize storage, rows read and rows written. Use indexed, bounded queries, immutable SHA-256 content deduplication and no-op writes for unchanged knowledge. No embedded replicas, synchronization, ORM, extra caching infrastructure or scheduled database jobs initially. Fail gracefully on exhausted quotas; never silently delete published knowledge or reachable revisions to save space.
- **Turso capacity investigation is complete for configuration purposes (operator-confirmed 2026-12-01).** The documented Free-plan allowances are sufficient to select conservative initial isolate-local application budgets while admission remains disabled. Do not reopen provider selection, repeat capacity or dashboard questions, or block configuration on current organization usage figures. Financial acceptance is closed within the Phase 75 operator-approved residual-risk amendment; preserve all Free-plan restrictions and budgets. See `spec/operational-contract.md`.
- Rate limiting is mandatory inside PMCP, independent of hosting provider. All public transports share the same policy and trusted identity-based counters. No provider-specific security service may be required for correctness. Cloudflare Workers may instantiate the full application in multiple isolates, each using bounded in-memory rate-limit counters and concurrency slots. Eviction or restart resets counters, never grants authorization. Limits are instance-local, not deployment-wide. Fail closed on counter errors. Durable knowledge must be stored separately; no security or user records in Turso. No Durable Objects, KV, D1, Redis or shared counter infrastructure.
- ESM modules, ES6+ classes and methods, single responsibility and exactly one exported implementation class per file; type-only files are permitted. Prefer explicit composition, short directed dependencies and no circular imports, service locators, re-export barrels or speculative layers. Keep method call paths simple and reviewable, not a spider web.
- Dependencies must be at least ten days old (including transitives), with no age exemptions or missing publication timestamps, no unapproved build scripts and no lockfile trust bypass.
- **PMCP dependency update** is the only automated lockfile-generation workflow. It runs on changes to root `package.json` or `pnpm-workspace.yaml` on `main` (or manual retry on `main`), uses pinned pnpm with `pnpm install --no-frozen-lockfile --ignore-scripts`, requires `pnpm audit --audit-level info` to pass with no known vulnerabilities at any severity, verifies frozen installation, and commits only the resulting `pnpm-lock.yaml` directly to `main`. No audit exclusions, registry-error bypasses or forced pushes. The existing repository write credential `PMCP_REPO_WRITE_TOKEN` is intended for any authorized job that commits back to this repository, not exclusively lockfile updates. Expose it only to the authorized commit step, never dependency installation or audit steps. Each job must validate its permitted changes before committing. If the lockfile is unchanged, an empty audited commit triggers normal CI. Normal CI uses frozen installation only, never generates or repairs a lockfile, and fails on dependency-file changes. Application pushes and empty audited commits trigger normal CI; designated documentation-only changes are excluded by the current workflow and binding operational contract. Manifest or workspace resolution changes may trigger CI before the audited lockfile commit; frozen installation must fail closed if the lockfile is stale. The subsequent audited commit triggers normal CI again.
- Every application workflow must call the shared reusable job **cleanup git workflow history** (`.github/workflows/cleanup-git-workflow-history.yml`) as its final job, with `needs` covering all application jobs and `if: always()` on trusted main runs. Give only that job `actions: write`; never elevate build/test jobs. Add each application workflow name to the cleanup workflow's completion trigger; cancelled runs and untrusted pull requests are covered by that independent trigger. Repository-wide retention is the four newest completed application workflow runs with success or failure combined, ordered by creation time; delete all other completed runs regardless of workflow or branch, including cancelled, skipped, neutral, stale and timed-out runs. Never delete queued or running runs. Standalone cleanup runs do not count toward the four and are removed on a subsequent sweep. GitHub deletes whole workflow runs, including their job logs and artifacts, not individual jobs. The cleanup workflow must not call itself or trigger recursively.
- CI must run `pnpm audit --audit-level high` over all dependencies, including development dependencies. High or critical vulnerabilities and audit failures block CI; no ignores or bypasses.


Markdown parsing uses mdast-util-from-markdown (micromark-backed CommonMark AST); preserve raw payload bytes via source positions. PMCP defines only its domain syntax, not a new Markdown parser.

## Production readiness and defensive hardening

**Secure and protected before production; incremental defensive hardening after production.**

Before deployment, satisfy all approved functional, protocol, security, data-integrity and zero-cost requirements. Establish a credible threat model and verify that required protections work in the intended environment. Do not deploy with known material vulnerabilities, broken authorization, unsafe credential handling, transaction-integrity defects, unverified mandatory provider safeguards or unresolved deployment prerequisites.

- **Production blockers:** demonstrable defects, credible material risks, unmet approved requirements and missing mandatory live acceptance evidence. Resolve these before production. Required protection includes authentication and independent scopes, trusted ingress and provider destinations, secret handling, input and output validation, transaction integrity, bounded resource use, fail-closed behavior and financial acceptance within the binding Phase 75 amendment.
- **Additional defensive hardening:** improvements beyond the required secure baseline, speculative failure permutations, exhaustive synthetic scenarios, optional optimizations and future compatibility work. Record these for prioritized work after authorized production deployment; do not let them indefinitely delay a secure, usable release.
- Do not reopen accepted components without concrete evidence of a material defect, changed requirement or deployment incompatibility. Assess newly discovered concerns against the actual deployment configuration and threat model; distinguish observed behavior from hypothetical risk. A credible material risk does not need a successful exploit to qualify as a blocker.
- Prioritize concrete outstanding product defects, the required Phase 86 application-scoped revocation smoke test with exact original credential rejection, remaining deployment evidence and explicit activation authorization. Do not reopen accepted financial, availability, Turso or connection investigations without material new evidence. Local simulated acceptance is not evidence of live provider guarantees.
- After deployment, prioritize additional hardening using observed production behavior and risk. Fix newly discovered material security or integrity defects promptly; defer neither essential safeguards nor incident response under the label of post-production hardening. Preserve existing safeguards and dependency, infrastructure and expenditure restrictions.

The objective is a secure, reliable, usable PMCP service, not indefinite pre-production testing or theoretical perfection. No speculative redesign, unnecessary infrastructure or weakening of acceptance criteria.

## Current implementation

The single application composition root is `PmcpApplication`, with `NodeHttpListener` and one stateless `McpEndpoint`. The official SDK owns MCP protocol handling. The five tool definitions and request validators are shared. OAuth read/write scopes govern the entire repository; there are no item or collection permissions.

One KnowledgeStore owns reading, searching and writing. Knowledge parsing, exact reference resolution, immutable mutation planning, transactional publication, retrieval, bounded search and all five tool handlers are implemented and tested locally. The durable schema is [knowledge-v1.sql](src/storage/knowledge-v1.sql). The local SQLite knowledge adapter is test-only; the remote transaction adapter uses the pinned official Turso serverless SDK for the new Turso Database engine. The Cloudflare production entry point is worker.ts; pmcp.ts is the local Node acceptance host. The dedicated Turso database has passed the manual functional acceptance workflow. KnowledgeSchema initializes only an empty database and verifies existing schema definitions by exact SQL token equivalence, ignoring only insignificant whitespace; structural differences prevent startup through PmcpApplication.create and PmcpApplication.listen. Never automatically migrate, repair or alter an existing schema. Structural migrations require explicit user approval.

Security uses one bounded in-memory rate limiter, a single in-process concurrency limiter, and sanitized rate-limited diagnostic output on stderr. No production local database. No security data in Turso. The SDK request handler tracks pending work through teardown.

Run `pnpm install --frozen-lockfile`, `pnpm audit --audit-level high` and `pnpm test`. Architecture tests verify literal relative imports across the production entry point, source and tests (including type imports), exported classes and observed runtime import cycles, not static typing or a complete method call graph.

## Deployment

Cloudflare Workers Free is the deployment target. Cloudflare-native OAuth is the approved authorization direction; evaluate Access Managed OAuth first under the mandatory policy above. The existing Node executable and loopback listener remain a local acceptance host, not the Cloudflare production runtime. WorkerApplication prepares the portable composition. Cloudflare runtime and scoped live identity/MCP connection acceptance are recorded; production knowledge operations remain disabled. The following listener configuration describes the local Node acceptance host, not the Cloudflare production ingress.

The listener binds IPv4 loopback only, behind a trusted HTTPS reverse proxy preserving the configured public Host header. Forwarded identity headers are ignored; all proxy traffic shares the socket peer ingress quota.

Required environment configuration:

- PMCP_RESOURCE_URL (HTTPS, /mcp)
- PMCP_OAUTH_ISSUER, PMCP_OAUTH_JWKS_URL
- PMCP_OAUTH_INTROSPECTION_URL, PMCP_OAUTH_INTROSPECTION_CLIENT_ID, PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET
- TURSO_DATABASE_URL, TURSO_AUTH_TOKEN (database-scoped read-write JWT), TURSO_READ_ONLY_AUTH_TOKEN (distinct database-scoped read-only JWT)
- PMCP_PORT (explicit loopback port, 1–65535), PMCP_FREE_TIER_VERIFIED=true (only after applicable acceptance requirements are satisfied and separate explicit production activation authorization is granted)

- Required explicit process-lifetime application allowances: PMCP_DB_MAX_TRANSACTIONS, PMCP_DB_MAX_STATEMENTS, PMCP_DB_MAX_RETURNED_ROWS, PMCP_DB_MAX_AFFECTED_ROWS, PMCP_DB_MAX_ACCOUNTED_BYTES (positive decimal integers; allocate from verified remaining capacity with headroom). No production default allocation.
- Optional PMCP_ALLOWED_ORIGINS (comma-separated HTTPS origins)

Start with `node pmcp.ts` only after configuring every required variable and completing the external deployment checks. The existing Free-tier flag is an operator attestation, not automatic billing enforcement. Keep it false until all applicable acceptance requirements and separate explicit activation authorization are satisfied. Phase 75 accepts bounded residual financial risk; it does not authorize charges.

Use one dedicated remote Turso database named pmcp. No local security databases or writable data directory are required. Never log or commit credentials. Preserve verified Free subscriptions, existing allocations and safeguards under the binding financial amendment. No provisioning or paid changes without explicit approval.

### Historical Cloudflare Free account verification — 2026-11-30

Historical evidence below is preserved within its original scope; subsequent operational-contract decisions supersede its outstanding-work statements.

Operator-supplied Cloudflare dashboard and subscription evidence confirms Workers Free is active, Zero Trust Free (Teams Free Base) is active and renews on 2026-12-30, and the existing account has administrator access. The onboarding screen offered Zero Trust Free at $0 per seat/month with a 50-seat limit. Workers usage displayed 0 of 100,000 daily requests and 0 of 200,000 daily observability events at inspection; these are point-in-time shared-account figures, not reserved PMCP capacity. The subscribed-products view listed only Workers Free and Teams Free Base; one payment method is registered. No payment instrument details, billing identity or address are retained here.

Official [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Zero Trust onboarding](https://developers.cloudflare.com/cloudflare-one/setup/) document Free-tier limits and no charge for Free-plan enrollment despite billing details being required. Additional operator-supplied billing dashboard evidence: the invoice list displayed one historical paid invoice and no outstanding invoices; Spend limits (Beta) classified Workers and Durable Objects as Free tier, with no activity recorded and no explicit account-wide $0 cap displayed; Billable usage (Beta) displayed only Spectrum with no data, and states that its data is estimated and refreshed daily. No current billable activity was visible in the supplied pages. This completes the billing dashboard review, not independent authenticated inspection or proof of all future charges being impossible. Operator-supplied MCP server creation form evidence also confirms that Cloudflare Access Managed OAuth is exposed in the existing Zero Trust Free account, with dedicated Access application protection, OAuth discovery, dynamic client registration, account-owned workers.dev or proxied hostname requirements, and default-deny Access policies. This establishes feature visibility, not successful activation, live interoperability, independent PMCP permissions, revocation guarantees or confirmed absence of feature-specific charges. No MCP server or Access application was saved. Remaining Zero Trust seat capacity, seat-exhaustion behavior and complete provider-side zero-cost enforcement remain unverified. Durable Objects remain prohibited for PMCP. These outstanding checks remain mandatory before deployment. Never upgrade, activate billable add-ons, enable paid overages or change billing settings without explicit user authorization. Recheck account status before production authorization; do not set the Free-tier attestation solely from this record.

### Historical Cloudflare Managed OAuth integration prerequisite — 2026-11-30

Historical setup evidence, not the current deployment status.

Operator-supplied configuration evidence shows an Allow policy with one rule was created and associated with the unsaved PMCP MCP server form. The form still rejects the proposed endpoint with the account-owned workers.dev or proxied hostname requirement. No successful MCP server registration, Access application activation, Worker deployment or custom-domain binding has been established. The proposed dedicated endpoint is https://pmcp.gunesis.net/mcp, subject to operator approval and actual hostname configuration. Access protects the entire hostname; do not reuse a hostname serving unrelated applications. Do not disable Managed OAuth or introduce a bypass to complete setup.

The official [Managed OAuth documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/) documents opaque client tokens, edge resolution to signed Access assertions, and Access-owned OAuth discovery/challenges. The existing RFC 9068 client-token and RFC 7662 introspection implementation cannot accept this profile as-is. The supported candidate is one Cloudflare-managed authentication boundary, validated Access assertion with configured team issuer and application audience, trusted edge provenance, stable principal identity, and independent PMCP read/write permission checks. [Worker Access context](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) can establish authenticated invocation provenance; verify its availability in the actual Managed OAuth path. Cloudflare documents [session revocation](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/), but specific Managed OAuth access/refresh-token revocation behavior must be established. Arbitrary client-specific PMCP OAuth scope grants have not been established; identity-based permissions would change the delegation model and must not be described as equivalent without explicit approval. The current security contract remains binding. No production authentication code changes, alternate ingress, account modification or deployment are authorized by this investigation.


### Cloudflare production authentication integration

The production Worker uses Cloudflare Access assertion verification and invocation-local ctx.access.aud, not the legacy OAuth verifier. Configure PMCP_ACCESS_ISSUER (team HTTPS origin), PMCP_ACCESS_AUDIENCE (application AUD), PMCP_READ_PRINCIPALS and PMCP_WRITE_PRINCIPALS (comma-separated canonical SHA-256 issuer/subject principal identifiers; explicit empty string grants none). Cloudflare owns OAuth discovery; the origin does not serve its former anonymous discovery document. The Node acceptance host retains its existing RFC 9068/introspection configuration for local tests only. No environment switch permits the legacy authentication path in the production entry. Local simulated invocation context and signed assertions do not prove live Cloudflare Managed OAuth provenance or revocation. Those remain mandatory deployment gates.

## Deployment acceptance (partially verified)

The [live Turso acceptance run of 2026-11-30](https://github.com/gunesis-game/pmcp/actions/runs/46524727236/job/142222602001) passed at commit `c429c7baa41421a89e579eb8b07e4dc4a6097d9b`, with 217 local tests and no known dependency vulnerabilities reported. The live workflow verified schema version 1 (22 catalog objects), restricted credentials, transactional writes, rollback visibility and pre-dispatch write-budget rejection. See [the operational contract](spec/operational-contract.md#manual-live-turso-acceptance) for scope and limitations.

Subsequent acceptance is recorded in the [operational contract](spec/operational-contract.md): independent live uncertain-commit reconciliation (2026-12-01); scoped live Managed OAuth identity and MCP connection (Phase 66, zero knowledge tools exposed); Phase 74 abandoned-session availability-risk acceptance; Phase 75 financial-risk acceptance; Phase 76 retention of mandatory independent live grant-specific revocation and original access/refresh rejection; Phase 86 single-principal rescoping of Phase 76 (S1 suspended, S2 and S3 replaced, exact original credential rejection retained). The Turso-managed session-routing trust amendment remains binding. These are scoped evidence and risk decisions, not proof of every provider behavior. Current verified baseline is 304/304 application tests, synthetic native-browser and local Worker acceptance, clean dependency audit and production dry run ([CI](https://github.com/gunesis-game/pmcp/actions/runs/47163371128)). Concrete five-tool discrepancies are resolved within [issue #4](https://github.com/gunesis-game/pmcp/issues/4) scope. Final cleanup [CI](https://github.com/gunesis-game/pmcp/actions/runs/47163739259) and Workers Builds succeeded; version 9d0f6296-bc9b-47fc-8920-9222bb2f7b04 independently verified at 100% allocation for commit 7eaa3281dbd1f36df01e9b09e895b6af8f9c6b88. [Deployment boundary acceptance](https://github.com/gunesis-game/pmcp/issues/6) is complete within recorded scope.

## Remaining work

- Concrete five-tool discrepancies tracked in #4 are resolved; do not add speculative functionality or repeat accepted work. The operator-approved initial-release policies permit intentional empty collections with existing removal and revision safeguards, retain all published revisions and dependencies without automatic garbage collection, and preserve exact origins without additional trust or attribution claims. These decisions supersede earlier open policy statements.
- Complete the Phase 86 application-scoped revocation smoke test under separate explicit live-test authorization. It must show attributable pre-expiry rejection of the exact original access token, with bounded persistence, and single-shot rejection of the unused original refresh token. No blind retries; an ambiguous issuance outcome stops issuance under the Phase 86 exception. The custom browser acceptance client is a suspended testing approach, not a product requirement. Existing regression evidence remains valid within scope.
- Deployment boundary checks are complete (#6). Live anonymous discovery (#7) verified a 401 Bearer `resource_metadata` challenge and confirmed that its advertised URL and the standard well-known URL both return metadata for the exact `/mcp` resource. Live authenticated MCP revision negotiation and the remaining production acceptance checks are tracked in [issue #7](https://github.com/gunesis-game/pmcp/issues/7).
- Complete applicable mandatory acceptance and obtain separate explicit production activation authorization. Keep both activation gates and PMCP_FREE_TIER_VERIFIED=false. No Cloudflare or Turso correspondence, new infrastructure, paid resources, billing changes or unauthorized genuine OAuth operations.

The direct HTTP knowledge API remains design-only. Do not add another transport without explicit approval. The operator uses ChatGPT and GitHub on phone or desktop; device choice does not impose a mobile-only engineering constraint.

## Repository automation commit credentials

**Binding credential purpose:** `PMCP_REPO_WRITE_TOKEN` is the shared repository automation write credential for any authorized job that commits back to `gunesis-game/pmcp`, including automatic package version increments and audited lockfile updates. Its name describes its repository-wide automation purpose. Do not restrict this credential to lockfile updates, request a separate token, or expand permissions merely because a different authorized job needs to commit. Authorization to use this credential does not independently authorize arbitrary repository changes: each job must enforce its approved change scope, isolate the credential to its commit operation, and preserve direct-main, concurrency and no-force-push safeguards.

Create a fine-grained personal access token restricted to `gunesis-game/pmcp` with repository Contents: Read and write (Metadata: Read is implicit). Add it under Settings → Secrets and variables → Actions as `PMCP_REPO_WRITE_TOKEN`. Use a short expiry and rotate it. A GitHub App installation token can replace the PAT with appropriate integration changes. The default GITHUB_TOKEN cannot trigger normal push-based CI. Do not paste tokens into repository files or chat. Main branch protection must permit the authorized token to push without force; do not weaken other protection rules. To retry after a failed audit or concurrent main update, use Actions → PMCP dependency update → Run workflow on main. Dependency changes are not accepted for deployment until the audited lockfile commit passes normal CI.

### Phase 89 Windows execution candidate and cleanup plan — 2026-12-04

**Preparation approved. Live status: NO-GO.** The operator approved preparing this candidate after reviewing that the only named-application credential demonstrated in the Cloudflare account-token form carries full administration of the PMCP Access application and its inline policies. Approval covers this design record. Credential creation, redirect mutation and live operations require their applicable separate authorization. [Issue #5](https://github.com/gunesis-game/pmcp/issues/5#issuecomment-7419000293)

**Exact candidate configuration.**

| Setting | Prepared value and verification |
| --- | --- |
| Browser and listener | Operator's local Windows browser and a one-run listener bound only to IPv4 `127.0.0.1:53635`. Pre-bind the exact port and stop if unavailable. Use a fresh browser profile for the ceremony. |
| Exact additional redirect | `http://127.0.0.1:53635/pmcp-oauth/callback`. Append this single literal to the existing PMCP application allowlist during a separately approved window. Preserve the two existing HTTPS entries and keep both broad localhost and loopback switches off. Require exact redirect echo in the authorized registration and exact reuse at exchange. Provider acceptance of this entry with both switches off is unverified. Do not rely on wildcard matching, choose another port silently, or perform an additional registration if this one is refused or ambiguous. |
| Administrative credential | Cloudflare **Account API token**, one policy, **Specified Access Applications → PMCP**, **Individual Access App → Admin**, with an absolute expiry no later than 60 minutes after issuance and client IP filtering if the egress address is verified and stable. Stop for review if the form cannot enforce this scope or sufficiently short expiry. No additional permission, resource scope, or existing token reuse. Verify the policy summary before creation. The runtime must pin the Cloudflare API host, account, PMCP application and revoke endpoint. The permission still allows other PMCP app management, including inline policies. |
| Credential custody | Operator loads the admin credential directly into the isolated elevated process by an approved ephemeral channel. Browser and replay process receive neither the admin token nor a handle that can access it. No console arguments, environment inheritance, chat, saved clipboard entries, files, or logs containing credential material. The secure delivery and bounded destruction of the real credential are still to be qualified. |
| Runtime coordination | Same-machine monotonic timing. Controller accepts only a credential-free, single-run signal over a confined local channel and sends a pinned application-scoped `revoke_tokens` request. Timestamp R at request dispatch. Reject unexpected signals or extra commands. Require a surviving cleanup path outside the replay process and a separately accessible containment path if the controller itself fails. |
| Activation | Preserve both gates and `PMCP_FREE_TIER_VERIFIED=false` throughout. No deploy, promotion, or rollback is part of this test. |

**Qualification before live authorization is used.** Preserve the accepted synthetic Windows evidence. The integrated mock verified wrong-state rejection, valid dummy callback and clean redirect, an automatic credential-free signal, and a simulated missing revocation acknowledgement followed by separate mock cleanup. It did not exercise actual HTTP revocation, the complete secret delivery and IPC boundary, or controller-loss recovery. Check those remaining boundaries at the exact live entry points using dummy material where possible. For query mode, validate the exact path, state and issuer binding, enforce single use and S256, and return an immediate clean redirect with no-store and no-referrer. Do not view, log, or copy the raw callback URL. Phase 85 covers only limited residual exposure of a one-time code after cleanup. Use the Phase 86 preflight, including single-principal and effective live configuration checks, stops, expiry margin, clock offset, and before-state digests. Record a credential-free inventory and take an in-memory or otherwise operator-protected baseline of the exact callback configuration before changing anything. Use a targeted dashboard edit where supported and verify effective configuration via read-only API after both edit and rollback. Stop on drift and reconcile uncertain changes independently.

**Run and rollback boundaries.** If separately authorized and all prerequisites are satisfied, execute the [binding Phase 86 sequence](spec/operational-contract.md#phase-86-binding-operator-approved-single-principal-oauth-revocation-rescoping--2026-12-03) as written. One DCR registration, one code exchange, one refresh and zero blind retries. A missing or ambiguous primary revocation response stops the test; it does not move R or permit rerunning the primary operation. Record the outcome, preserve disabled production, and execute the authorized final cleanup path. Where issuance is ambiguous, apply the Phase 86 no-compromise exception and escalation rules rather than infer that all grants were contained. Mandatory final revocation for the authorized run, the separately approved scope for ambiguity containment, and suspected-compromise actions must be explicit in the live authorization record.

On every run outcome, reconcile the final application-scoped revocation result before discarding the administrative path. If the controller stops or the result cannot be verified, use the independently approved containment path or stop and escalate for the operator decision required by Phase 86. Destroy local token material and the per-run HMAC key, close the listener and isolated processes, and remove only the added callback entry. Compare the resulting configuration and policy digests to the baseline, leaving other callback entries intact. Revoke the temporary administrative token through the independent operator path and confirm it is no longer active. Update the private client inventory, record final cleanup and disclose only the Phase 86 sanitized evidence. Application-wide revocation affects other clients of PMCP; the operator re-authenticates them afterward. Do not assume removal of the callback deletes the DCR registration. If a rollback edit or token revocation is ambiguous, reconcile on the read-only control plane before another mutation.

Sources: [Cloudflare Managed OAuth redirect controls](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/), [application revocation API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/revoke_tokens/), [API token restrictions](https://developers.cloudflare.com/fundamentals/api/how-to/restrict-tokens/) and [RFC 8252 loopback redirects](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3).
