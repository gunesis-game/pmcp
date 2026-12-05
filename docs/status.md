# Current status and remaining work

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · **Status** · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** what is accepted today and where each remaining item is tracked. Keep this page short and current. Open work is tracked in GitHub issues; this page links to them and must not become a second backlog.

## Summary

**Status:** Core implementation and local security acceptance passed; live Turso functional and uncertain-commit acceptance and scoped live Cloudflare MCP connection acceptance recorded. Production knowledge operations remain disabled pending mandatory live revocation/rejection, remaining OAuth interoperability qualification and explicit activation.  
**Target:** Cloudflare Workers Free, Cloudflare-native OAuth (Access Managed OAuth; live revocation acceptance pending), and existing Turso Free; one deployed stateless application with instance-local safeguards. Node.js 26.13.1 and pnpm 12.24.0 remain the pinned development and acceptance toolchain.

## Open work (tracked in GitHub)

| Item | Issue |
| --- | --- |
| Phase 86 OAuth revocation acceptance (S3 application-scoped containment, S4/S5 exact original access/refresh rejection, S6 reduced evidence; S1/S2 suspended or replaced while single-principal) | [#5](https://github.com/gunesis-game/pmcp/issues/5) (research history in closed [#9](https://github.com/gunesis-game/pmcp/issues/9)–[#14](https://github.com/gunesis-game/pmcp/issues/14)) |
| Build the manual Phase 86 live workflow (`pmcp-phase86-live.yml`) | [#20](https://github.com/gunesis-game/pmcp/issues/20) |
| Operator decisions for the live run (D1–D5) and production (D6) | [#21](https://github.com/gunesis-game/pmcp/issues/21) |
| Production acceptance, controlled promotion/rollback and activation authorization | [#7](https://github.com/gunesis-game/pmcp/issues/7) |
| Release tracking, version qualification and definition of done | [#8](https://github.com/gunesis-game/pmcp/issues/8) |
| Exclude new documentation paths from Workers Builds (operator dashboard action) | [#15](https://github.com/gunesis-game/pmcp/issues/15) |
| Decision: retire the suspended mock OAuth browser acceptance suite | [#18](https://github.com/gunesis-game/pmcp/issues/18) |
| Extract duplicated test setup into shared helpers | [#19](https://github.com/gunesis-game/pmcp/issues/19) |

## Path to production

One ordered path takes PMCP from today to a live production release. Each stage starts only after the previous one passes, and each stage's detail lives in its issue. Stage 0 runs in parallel with Stages 1–5.

| Stage | Outcome | Gate | Issue |
| --- | --- | --- | --- |
| 0. Parallel work | Versioning qualified; Workers Builds exclusions; mock-suite decision; shared test helpers | None | [#8](https://github.com/gunesis-game/pmcp/issues/8), [#15](https://github.com/gunesis-game/pmcp/issues/15), [#18](https://github.com/gunesis-game/pmcp/issues/18), [#19](https://github.com/gunesis-game/pmcp/issues/19) |
| 1. Build | Manual main-only Windows live workflow with a green `dry` run | Development already approved | [#20](https://github.com/gunesis-game/pmcp/issues/20) |
| 2. Provision | Live-run callback, sign-in and recovery credentials in an isolated environment; read-only preflight passes | Operator decisions D1–D4 | [#21](https://github.com/gunesis-game/pmcp/issues/21) |
| 3. Qualify | Unattended sign-in, whole-runner recovery and dispatch timing demonstrated, or a demonstrated blocker recorded | D5, first approval | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 4. Live run | One genuine Phase 86 run proving S3–S6 | D5, second approval | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 5. Close security gate | Evidence committed; temporary callback and credentials removed | None | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 6. Production acceptance | Promotion and rollback observed; activation approved and smoke-checked | D6 | [#7](https://github.com/gunesis-game/pmcp/issues/7) |
| 7. Release | Accepted commit, Worker UUID and evidence recorded; version tagged; production live | None | [#8](https://github.com/gunesis-game/pmcp/issues/8) |

The current stage is 0 and 1. Nothing on this path authorizes a live operation; each gate is a separate explicit operator approval recorded in the [decision register](decisions.md).

## Deployment acceptance (partially verified)

The live Turso acceptance run of 2026-11-30 (Actions run 46524727236, since deleted by workflow retention) passed at commit `c429c7baa41421a89e579eb8b07e4dc4a6097d9b`, with 217 local tests and no known dependency vulnerabilities reported. The live workflow verified schema version 1 (22 catalog objects), restricted credentials, transactional writes, rollback visibility and pre-dispatch write-budget rejection. See [the operational contract](records/storage-and-runtime-2026-11.md#manual-live-turso-acceptance) for scope and limitations.

Subsequent acceptance is recorded in the [decision records](records/README.md): independent live uncertain-commit reconciliation (2026-12-01); scoped live Managed OAuth identity and MCP connection (Phase 66, zero knowledge tools exposed); Phase 74 abandoned-session availability-risk acceptance; Phase 75 financial-risk acceptance; Phase 76 retention of mandatory independent live grant-specific revocation and original access/refresh rejection; Phase 86 single-principal rescoping of Phase 76 (S1 suspended, S2 and S3 replaced, exact original credential rejection retained). The Turso-managed session-routing trust amendment remains binding. These are scoped evidence and risk decisions, not proof of every provider behavior. Current verified baseline is 304/304 application tests, synthetic native-browser and local Worker acceptance, clean dependency audit and production dry run (CI run 47163371128, since deleted by workflow retention). Concrete five-tool discrepancies are resolved within [issue #4](https://github.com/gunesis-game/pmcp/issues/4) scope. Final cleanup CI (run 47163739259, since deleted by workflow retention) and Workers Builds succeeded; version 9d0f6296-bc9b-47fc-8920-9222bb2f7b04 independently verified at 100% allocation for commit 7eaa3281dbd1f36df01e9b09e895b6af8f9c6b88. [Deployment boundary acceptance](https://github.com/gunesis-game/pmcp/issues/6) is complete within recorded scope.

Workflow runs older than the four newest are deleted by the repository retention policy, so run links are not durable evidence. Since 2026-12-04 every successful PMCP CI run on `main` attaches a durable evidence note to the exact tested commit; see [deployment — CI evidence](deployment.md#ci-evidence).

## Remaining work

- Concrete five-tool discrepancies tracked in #4 are resolved; do not add speculative functionality or repeat accepted work. The operator-approved initial-release policies permit intentional empty collections with existing removal and revision safeguards, retain all published revisions and dependencies without automatic garbage collection, and preserve exact origins without additional trust or attribution claims. These decisions supersede earlier open policy statements.
- Complete the Phase 86 application-scoped revocation smoke test under separate explicit live-test authorization, through Stages 1–5 of the [path to production](#path-to-production). It must show attributable pre-expiry rejection of the exact original access token, with bounded persistence, and single-shot rejection of the unused original refresh token. No blind retries; an ambiguous issuance outcome stops issuance under the Phase 86 exception. The custom browser acceptance client remains suspended except for the approved unattended, manually triggered Windows live workflow using the existing harness. Follow the [current execution specification](directives.md#current-phase-86-execution-specification-binding); ordinary CI remains synthetic-only. Unattended fresh authorization, exact callback approval and whole-runner recovery are not yet qualified. Existing regression evidence remains valid within scope.
- Deployment boundary checks are complete (#6). Live anonymous discovery (#7) verified a 401 Bearer `resource_metadata` challenge and confirmed that its advertised URL and the standard well-known URL both return metadata for the exact `/mcp` resource. Live authenticated MCP revision negotiation and the remaining production acceptance checks are tracked in [issue #7](https://github.com/gunesis-game/pmcp/issues/7).
- Complete applicable mandatory acceptance and obtain separate explicit production activation authorization. Keep both activation gates and PMCP_FREE_TIER_VERIFIED=false. No Cloudflare or Turso correspondence, new infrastructure, paid resources, billing changes or unauthorized genuine OAuth operations.

The direct HTTP knowledge API remains design-only ([transport status](architecture.md#public-boundary)). Do not add another transport without explicit approval.
