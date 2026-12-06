# Current status and remaining work

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · **Status** · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** what is accepted today and where each remaining item is tracked. Keep this page short and current. Open work is tracked in GitHub issues; this page links to them and must not become a second backlog.

## Summary

**Status:** Core implementation and local security acceptance passed; live Turso functional and uncertain-commit acceptance and scoped live Cloudflare MCP connection acceptance recorded. Phase 86 live revocation/rejection (S1–S6) was accepted on 2026-12-06. Production knowledge operations remain disabled until the first promotion under the approved [canonical CI/CD](https://github.com/gunesis-game/pmcp/issues/24) pipelines.  
**Target:** Cloudflare Workers Free, Cloudflare-native OAuth (Access Managed OAuth; live revocation S1–S6 accepted 2026-12-06), and Turso Free; two deployments of one stateless application, release candidate (`pmcp-rc.gunesis.net`, own Turso database) and production (`pmcp.gunesis.net`, existing Turso database), from 2026-12-06 ([#24](https://github.com/gunesis-game/pmcp/issues/24)) with instance-local safeguards. Node.js 26.13.1 and pnpm 12.24.0 remain the pinned development and acceptance toolchain.
**Identity:** Gmail addresses only. The Cloudflare Access Allow policy is the sole membership list and every admitted identity reads and writes; the Worker rejects any assertion without a Gmail `email` claim ([membership](records/phase-86-89-oauth-revocation.md#access-policy-membership-decision--2026-12-05), [Gmail requirement](records/phase-86-89-oauth-revocation.md#gmail-identity-requirement--2026-12-05)). The Phase 86 end-to-end workflow signs in as one of these ordinary identities ([record](records/phase-86-89-oauth-revocation.md#workflow-identity-is-an-ordinary-identity--2026-12-05)). The live Worker still runs the earlier principal-list version until a new version is promoted.

## Open work (tracked in GitHub)

| Item | Issue |
| --- | --- |
| Canonical CI/CD: release candidate and production pipelines on the Cloudflare and Turso APIs (approved 2026-12-06, [record](records/cicd-pipelines-2026-12-06.md#canonical-cicd-approval--2026-12-06)) | [#24](https://github.com/gunesis-game/pmcp/issues/24) |
| Release tracking, version qualification and definition of done; becomes the promote pipeline's version tag (#24 step 6) | [#8](https://github.com/gunesis-game/pmcp/issues/8) |
| Production acceptance; becomes promotion, rollback and the production smoke check (#24 step 6) | [#7](https://github.com/gunesis-game/pmcp/issues/7) |

## Path to production

PMCP reaches production through the [#24](https://github.com/gunesis-game/pmcp/issues/24) build steps, in order. Each step is a workflow change with its own green run, recorded in the [CI/CD record](records/cicd-pipelines-2026-12-06.md).

| Step | Outcome |
| --- | --- |
| 1. Bootstrap | The operator creates the Cloudflare master token, the release candidate Turso database and Turso group tokens, and stores them with the Gmail app password as the [five GitHub secrets](records/cicd-pipelines-2026-12-06.md#github-secrets-reduced-to-five--2026-12-06) |
| 2. Configure Cloudflare | `cloudflare-config` and the config file; release candidate Worker `pmcp-rc` on `pmcp-rc.gunesis.net` with its own Access application and policy |
| 3. Build and deploy | `build` and `deploy`; the release-candidate pipeline on every push; Workers Builds unlinked |
| 4. Release candidate database | Its own Turso database, reset per run; integration tests and `e2e-turso` against it |
| 5. Tokens and E2E OAuth2 | Per-run tokens; `e2e-oauth2` against the release candidate; `PMCP_FREE_TIER_VERIFIED` and the activation gates removed; old OAuth workflows deleted |
| 6. Promote | Manual promotion refused without complete release-candidate evidence; rollback; production smoke check. The first promotion takes production live |
| 7. Retire | Old secrets, workflows and docs removed |

Phase 86 S1–S6 were accepted on 2026-12-06 ([record](records/phase-86-live-runs-2026-12-06.md#run-approvals-disclosure-review-and-s1s6-live-acceptance--2026-12-06)); `e2e-oauth2` reproduces them on every release candidate, together with the Gmail `email` claim on the Managed OAuth assertion. Step 1 is done ([record](records/cicd-pipelines-2026-12-06.md#step-1-bootstrap-complete--2026-12-06)). Cloudflare was reset to a [clean slate](records/cicd-pipelines-2026-12-06.md#cloudflare-clean-slate--2026-12-06) after a [configuration snapshot](records/cloudflare-snapshot-2026-12-06.md): Steps 2 to 4 are done ([record](records/cicd-pipelines-2026-12-06.md#usage-check-reads-each-databases-usage--2026-12-06)) and step 5 passed with both `e2e-oauth2` runs on the release candidate ([record](records/cicd-pipelines-steps-5-7-2026-12-06.md#step-5-passed-both-e2e-oauth2-runs-on-the-release-candidate--2026-12-06)). Production still has no deployment. Step 6 is in progress: promote, rollback and the production smoke check are built ([record](records/cicd-pipelines-steps-5-7-2026-12-06.md#step-6-started-promote-rollback-and-production-smoke-check--2026-12-06)) and pass with the first promotion.

## Deployment acceptance (partially verified)

The live Turso acceptance run of 2026-11-30 (Actions run 46524727236, since deleted by workflow retention) passed at commit `c429c7baa41421a89e579eb8b07e4dc4a6097d9b`, with 217 local tests and no known dependency vulnerabilities reported. The live workflow verified schema version 1 (22 catalog objects), restricted credentials, transactional writes, rollback visibility and pre-dispatch write-budget rejection. See [the operational contract](records/storage-and-runtime-2026-11.md#manual-live-turso-acceptance) for scope and limitations.

Subsequent acceptance is recorded in the [decision records](records/README.md): independent live uncertain-commit reconciliation (2026-12-01); scoped live Managed OAuth identity and MCP connection (Phase 66, zero knowledge tools exposed); Phase 74 abandoned-session availability-risk acceptance; Phase 75 financial-risk acceptance; Phase 76 retention of mandatory independent live grant-specific revocation and original access/refresh rejection; Phase 86 single-principal rescoping of Phase 76 (S1 suspended, S2 and S3 replaced, exact original credential rejection retained), reversed on 2026-12-05 when S1–S3 were reinstated. The Turso-managed session-routing trust amendment remains binding. These are scoped evidence and risk decisions, not proof of every provider behavior. Latest recorded live state (read-only Cloudflare API, 2026-12-05): active fail-closed version `3fa83b16-5a2b-479f-a410-76c1b3b5a295` at 100% with `PMCP_FREE_TIER_VERIFIED=false`; newest inactive upload version 144, `d40d0ce3-6916-4971-a307-93c21ee5ea0d`; workers.dev and previews disabled; Access callbacks and loopback settings unchanged ([record](records/phase-86-89-oauth-revocation.md#read-only-cloudflare-api-observation--2026-12-05)). Latest recorded CI baseline: commit `395c431`, package 0.1.1, 329/329 tests, clean audit ([record](records/phase-86-89-oauth-revocation.md#phase-86-preflight-qualification--2026-12-05)). It is a snapshot, not a preflight: each step of the [path to production](#path-to-production) rechecks live state. Earlier baselines (304/304 tests; version `9d0f6296` for commit `7eaa328`) are superseded. Concrete five-tool discrepancies are resolved within [issue #4](https://github.com/gunesis-game/pmcp/issues/4) scope. [Deployment boundary acceptance](https://github.com/gunesis-game/pmcp/issues/6) is complete within recorded scope.

Workflow runs older than the four newest are deleted by the repository retention policy, so run links are not durable evidence. Since 2026-12-04 every successful CI run on `main` attaches a durable evidence note to the exact tested commit; see [deployment — CI evidence](deployment.md#ci-evidence).

## Remaining work

All remaining work follows the [path to production](#path-to-production) in [#24](https://github.com/gunesis-game/pmcp/issues/24).

- `PMCP_FREE_TIER_VERIFIED` is gone (step 5): the release candidate runs fully on behind Access. Production has no deployment, and no workflow deploys it before the promotion (step 6). `e2e-oauth2` replaced the Phase 86 workflows (step 5); their old secrets and the operator manual are retired at step 7.
- Do not reopen accepted work: the five-tool discrepancies (#4), deployment boundary checks (#6), Phase 86 S1–S6 (#5) and the initial-release product policies ([decision register](decisions.md#risk-acceptances-and-product-policy)).
- No Cloudflare or Turso correspondence, paid resources or billing changes. New infrastructure is limited to what #24 specifies.

The direct HTTP knowledge API remains design-only ([transport status](architecture.md#public-boundary)). Do not add another transport without explicit approval.
