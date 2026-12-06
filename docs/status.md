# Current status and remaining work

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · **Status** · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** what is accepted today and where each remaining item is tracked. Keep this page short and current. Open work is tracked in GitHub issues; this page links to them and must not become a second backlog.

## Summary

**Status:** Core implementation and local security acceptance passed; live Turso functional and uncertain-commit acceptance and scoped live Cloudflare MCP connection acceptance recorded. Phase 86 live revocation/rejection (S1–S6) was accepted on 2026-12-06. Production knowledge operations remain disabled pending the close of the Phase 86 security gate, remaining OAuth interoperability qualification and explicit activation.  
**Target:** Cloudflare Workers Free, Cloudflare-native OAuth (Access Managed OAuth; live revocation S1–S6 accepted 2026-12-06), and existing Turso Free; one deployed stateless application with instance-local safeguards. Node.js 26.13.1 and pnpm 12.24.0 remain the pinned development and acceptance toolchain.
**Identity:** Gmail addresses only. The Cloudflare Access Allow policy is the sole membership list and every admitted identity reads and writes; the Worker rejects any assertion without a Gmail `email` claim ([membership](records/phase-86-89-oauth-revocation.md#access-policy-membership-decision--2026-12-05), [Gmail requirement](records/phase-86-89-oauth-revocation.md#gmail-identity-requirement--2026-12-05)). The Phase 86 end-to-end workflow signs in as one of these ordinary identities ([record](records/phase-86-89-oauth-revocation.md#workflow-identity-is-an-ordinary-identity--2026-12-05)). The live Worker still runs the earlier principal-list version until a new version is promoted.

## Open work (tracked in GitHub)

| Item | Issue |
| --- | --- |
| Phase 86 OAuth revocation acceptance: S1–S6 all mandatory again since a second admitted identity was approved on 2026-12-05 ([decision](records/phase-86-89-oauth-revocation.md#phase-86-two-principal-decision-and-s1s3-reinstatement--2026-12-05)) | [#5](https://github.com/gunesis-game/pmcp/issues/5) (S1–S3 research history in closed [#9](https://github.com/gunesis-game/pmcp/issues/9)–[#11](https://github.com/gunesis-game/pmcp/issues/11)) |
| Build the manual Phase 86 live workflow (`e2e-cloudflare-oauth.yml`) | [#20](https://github.com/gunesis-game/pmcp/issues/20) |
| Operator decisions for the live run (D1–D5) and production (D6) | [#21](https://github.com/gunesis-game/pmcp/issues/21) |
| Production acceptance, controlled promotion/rollback and activation authorization | [#7](https://github.com/gunesis-game/pmcp/issues/7) |
| Release tracking, version qualification and definition of done | [#8](https://github.com/gunesis-game/pmcp/issues/8) |
| Exclude new documentation paths from Workers Builds (operator dashboard action) | [#15](https://github.com/gunesis-game/pmcp/issues/15) |

## Path to production

One ordered path takes PMCP from today to a live production release. Each stage starts only after the previous one passes, and each stage's detail lives in its issue. Stage 0 runs in parallel with Stages 1–5.

| Stage | Outcome | Gate | Issue |
| --- | --- | --- | --- |
| 0. Parallel work | Versioning qualified; Workers Builds exclusions (mock-suite retirement #18 and shared test helpers #19 done) | None | [#8](https://github.com/gunesis-game/pmcp/issues/8), [#15](https://github.com/gunesis-game/pmcp/issues/15) |
| 1. Build | Manual main-only Windows live workflow with a green `dry` run; per-identity S1–S3 ([specified](records/phase-86-per-identity-revocation-2026-12-05.md#per-identity-s1s3-decision--2026-12-05)) implemented; preflight updated to the approved admitted Gmail identities | Development already approved | [#20](https://github.com/gunesis-game/pmcp/issues/20) |
| 2. Provision | Email PIN login and Gmail-only Access Allow policy admitting the approved identities, including the one the workflow signs in as; callback and valid D3 recovery credential in place; Worker version with Access membership and Gmail checks promoted; read-only preflight passes | Operator decisions D1–D4; separate approvals for Access changes and promotion | [#21](https://github.com/gunesis-game/pmcp/issues/21) |
| 3. Qualify | Unattended sign-in, whole-runner recovery and dispatch timing demonstrated, or a demonstrated blocker recorded | D5, first approval | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 4. Live run | One genuine Phase 86 run proving S1–S6 | D5, second approval | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 5. Close security gate | Evidence committed; Phase 86 test setup kept for on-demand runs; valid D3 recovery credential retained under the [reuse policy](records/phase-86-per-identity-revocation-2026-12-05.md#d3-recovery-token-reuse-and-rotation--2026-12-05) | None | [#5](https://github.com/gunesis-game/pmcp/issues/5) |
| 6. Production acceptance | Promotion and rollback observed; activation approved and smoke-checked | D6 | [#7](https://github.com/gunesis-game/pmcp/issues/7) |
| 7. Release | Accepted commit, Worker UUID and evidence recorded; version tagged; production live | None | [#8](https://github.com/gunesis-game/pmcp/issues/8) |

Stage 3 qualification passed on 2026-12-06 and `live` is enabled ([record](records/phase-86-per-identity-revocation-2026-12-05.md#live-mode-enabled--2026-12-06)); Stage 4 passed on 2026-12-06: the operator accepted S1–S6 from the second `live` run and the first S2 drill run ([record](records/phase-86-live-runs-2026-12-06.md#run-approvals-disclosure-review-and-s1s6-live-acceptance--2026-12-06)). Stage 5 is next. Nothing on this path authorizes a live operation; each gate is a separate explicit operator approval recorded in the [decision register](decisions.md).

## Deployment acceptance (partially verified)

The live Turso acceptance run of 2026-11-30 (Actions run 46524727236, since deleted by workflow retention) passed at commit `c429c7baa41421a89e579eb8b07e4dc4a6097d9b`, with 217 local tests and no known dependency vulnerabilities reported. The live workflow verified schema version 1 (22 catalog objects), restricted credentials, transactional writes, rollback visibility and pre-dispatch write-budget rejection. See [the operational contract](records/storage-and-runtime-2026-11.md#manual-live-turso-acceptance) for scope and limitations.

Subsequent acceptance is recorded in the [decision records](records/README.md): independent live uncertain-commit reconciliation (2026-12-01); scoped live Managed OAuth identity and MCP connection (Phase 66, zero knowledge tools exposed); Phase 74 abandoned-session availability-risk acceptance; Phase 75 financial-risk acceptance; Phase 76 retention of mandatory independent live grant-specific revocation and original access/refresh rejection; Phase 86 single-principal rescoping of Phase 76 (S1 suspended, S2 and S3 replaced, exact original credential rejection retained), reversed on 2026-12-05 when S1–S3 were reinstated. The Turso-managed session-routing trust amendment remains binding. These are scoped evidence and risk decisions, not proof of every provider behavior. Latest recorded live state (read-only Cloudflare API, 2026-12-05): active fail-closed version `3fa83b16-5a2b-479f-a410-76c1b3b5a295` at 100% with `PMCP_FREE_TIER_VERIFIED=false`; newest inactive upload version 144, `d40d0ce3-6916-4971-a307-93c21ee5ea0d`; workers.dev and previews disabled; Access callbacks and loopback settings unchanged ([record](records/phase-86-89-oauth-revocation.md#read-only-cloudflare-api-observation--2026-12-05)). Latest recorded CI baseline: commit `395c431`, package 0.1.1, 329/329 tests, clean audit ([record](records/phase-86-89-oauth-revocation.md#phase-86-preflight-qualification--2026-12-05)). It is a snapshot, not a preflight: each stage of the [path to production](#path-to-production) rechecks live state. Earlier baselines (304/304 tests; version `9d0f6296` for commit `7eaa328`) are superseded. Concrete five-tool discrepancies are resolved within [issue #4](https://github.com/gunesis-game/pmcp/issues/4) scope. [Deployment boundary acceptance](https://github.com/gunesis-game/pmcp/issues/6) is complete within recorded scope.

Workflow runs older than the four newest are deleted by the repository retention policy, so run links are not durable evidence. Since 2026-12-04 every successful CI run on `main` attaches a durable evidence note to the exact tested commit; see [deployment — CI evidence](deployment.md#ci-evidence).

## Remaining work

All remaining work follows the [path to production](#path-to-production); each issue there holds its own acceptance criteria.

- Phase 86 acceptance criteria are in [#5](https://github.com/gunesis-game/pmcp/issues/5); execution constraints are in the [current execution specification](directives.md#current-phase-86-execution-specification-binding). Unattended fresh authorization, exact callback approval and whole-runner recovery are not yet qualified ([#21](https://github.com/gunesis-game/pmcp/issues/21)). Ordinary CI remains synthetic-only.
- Production acceptance is in [#7](https://github.com/gunesis-game/pmcp/issues/7). Live anonymous discovery is verified there; live authenticated MCP revision negotiation is not.
- Do not reopen accepted work: the five-tool discrepancies (#4), deployment boundary checks (#6) and the initial-release product policies ([decision register](decisions.md#risk-acceptances-and-product-policy)).
- Both activation gates stay closed and `PMCP_FREE_TIER_VERIFIED=false` until Stage 6 approval. No Cloudflare or Turso correspondence, new infrastructure, paid resources, billing changes or unauthorized genuine OAuth operations.

The direct HTTP knowledge API remains design-only ([transport status](architecture.md#public-boundary)). Do not add another transport without explicit approval.
