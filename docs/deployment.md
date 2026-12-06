# Deployment and runtime configuration

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · [Status](status.md) · [Architecture](architecture.md) · **Deployment** · [Records](records/README.md)

**Purpose:** how PMCP runs locally and on Cloudflare, and which configuration it requires. Production activation is prohibited until the gates in [decisions.md](decisions.md#production-activation) are met; the controlled promotion and rollback procedure is maintained in [#7](https://github.com/gunesis-game/pmcp/issues/7).

## Deployment

Cloudflare Workers Free is the deployment target. Cloudflare Access Managed OAuth is the selected production authentication ([directives](directives.md#production-oauth-direction--cloudflare-first-mandatory)); its live revocation acceptance is tracked in [#5](https://github.com/gunesis-game/pmcp/issues/5). The existing Node executable and loopback listener remain a local acceptance host, not the Cloudflare production runtime. WorkerApplication prepares the portable composition. Cloudflare runtime and scoped live identity/MCP connection acceptance are recorded; production knowledge operations remain disabled. The following listener configuration describes the local Node acceptance host, not the Cloudflare production ingress.

The listener binds IPv4 loopback only, behind a trusted HTTPS reverse proxy preserving the configured public Host header. Forwarded identity headers are ignored; all proxy traffic shares the socket peer ingress quota.

Required environment configuration:

- PMCP_RESOURCE_URL (HTTPS, /mcp)
- PMCP_OAUTH_ISSUER, PMCP_OAUTH_JWKS_URL
- PMCP_OAUTH_INTROSPECTION_URL, PMCP_OAUTH_INTROSPECTION_CLIENT_ID, PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET
- TURSO_DATABASE_URL, TURSO_AUTH_TOKEN (read-write JWT), TURSO_READ_ONLY_AUTH_TOKEN (distinct read-only JWT); both scoped to the same database or the same Turso group ([amendment](records/cicd-pipelines-2026-12-06.md#turso-group-credentials-accepted--2026-12-06))
- PMCP_PORT (explicit loopback port, 1–65535)

- Required explicit process-lifetime application allowances: PMCP_DB_MAX_TRANSACTIONS, PMCP_DB_MAX_STATEMENTS, PMCP_DB_MAX_RETURNED_ROWS, PMCP_DB_MAX_AFFECTED_ROWS, PMCP_DB_MAX_ACCOUNTED_BYTES (positive decimal integers; allocate from verified remaining capacity with headroom). No production default allocation.
- Optional PMCP_ALLOWED_ORIGINS (comma-separated HTTPS origins)

Start with `node pmcp.ts` only after configuring every required variable and completing the external deployment checks. The existing Free-tier flag is an operator attestation, not automatic billing enforcement. Keep it false until all applicable acceptance requirements and separate explicit activation authorization are satisfied. Phase 75 accepts bounded residual financial risk; it does not authorize charges.

Use one dedicated remote Turso database named pmcp. No local security databases or writable data directory are required. Never log or commit credentials. Preserve verified Free subscriptions, existing allocations and safeguards under the binding financial amendment. No provisioning or paid changes without explicit approval.

## Cloudflare production authentication

The production Worker's authentication configuration (`PMCP_ACCESS_ISSUER`, `PMCP_ACCESS_AUDIENCE`) is specified in [spec/security.md — Cloudflare production authentication integration](../spec/security.md#cloudflare-production-authentication-integration). The committed production configuration is `wrangler.json`, guarded by `tests/unit/production-config.test.mjs`. Who may use PMCP is managed only in the Cloudflare Access policy, not in this repository ([decision](records/phase-86-89-oauth-revocation.md#access-policy-membership-decision--2026-12-05)).

## Workflows

All workflows are in `.github/workflows/` ([layout decision](records/ci-workflows-2026-12-05.md#workflow-structure-decision--2026-12-05)). Each calls the cleanup workflow as its final job. Toolchain installation and caching go through `.github/actions/setup-toolchain`; helper scripts are in `scripts/ci/`.

| Workflow | File | Trigger | What it does |
| --- | --- | --- | --- |
| CI | `ci.yml` | push to `main`, pull request (not documentation-only) | Build (frozen install, audit, Worker bundle dry run) → Unit tests (`tests/unit/`) → Integration tests: Linux (`tests/integration/`, local Worker runtime) and Windows (browser callback, PowerShell handoff) → Record evidence and version (`main` only) → Deploy rc. On `main` the build stores the Worker bundle keyed by commit; the commit that needs no version increment is deployed to the release candidate through `deploy.yml` ([#24](https://github.com/gunesis-game/pmcp/issues/24)). Synthetic up to the record job. |
| Deploy (reusable) | `deploy.yml` | called | Restores the commit's stored bundle (never rebuilds), applies the database schema for the stage, mints a per-run `deploy` token, uploads the bundle as the stage's Worker through the Cloudflare API with its settings and Turso secrets, turns workers.dev off, attaches the hostname and checks its proxied DNS record (detaching and attaching the domain again if the record is missing), turns Bot Fight Mode off, runs the read-only smoke check (Access answers in front of the Worker, Access publishes discovery metadata naming the stage resource and the team domain, and the commit's version is active alone at 100% with workers.dev off; no sign-in, no writes), turns Bot Fight Mode back on (`always()`; the final job and the sweeper make sure), deletes the token. Given a bundle digest (promotion), it refuses any other bundle before the schema step. Shares the `pmcp-cloudflare` concurrency group. |
| Promote | `promote.yml` | manual, `main`, commit input | Refuses the commit unless its evidence note has the CI record, a release-candidate record, and both `e2e-oauth2` records of that release-candidate run with every check observed (`scripts/cicd/promotion.mjs gate`); refuses unless production in Cloudflare matches [`cicd/cloudflare.json`](../cicd/cloudflare.json); then deploys production with the release candidate's bundle (same sha256), schema applied, smoke-checked; appends a promotion record to the commit's note and tags its `package.json` version (`v<version>`). The first successful promotion is production going live. |
| Rollback | `rollback.yml` | manual, `main`, optional commit | Redeploys an earlier production Worker version at 100% (the exact bundle and bindings it was promoted with; nothing rebuilt): the commit given, or the newest earlier promoted one that production was not rolled back from. Refuses unless the production schema equals the target's (read-only compare). Smoke-checks and appends a rollback record to the commit left. Data and schema are never changed. |
| Configure Cloudflare | `configure-cloudflare.yml` | manual, `main` | Plans, or applies, [`cicd/cloudflare.json`](../cicd/cloudflare.json) for `rc`, `production` or both through the reusable `cloudflare-config.yml` ([#24](https://github.com/gunesis-game/pmcp/issues/24)). Rebuilds from an empty account; reports settings the file does not name and never deletes them. |
| Cloudflare config (reusable) | `cloudflare-config.yml` | called | Mints a per-run Cloudflare token from `CLOUDFLARE_MASTER_TOKEN`, plans or applies, deletes the token. Shares the `pmcp-cloudflare` concurrency group. |
| Maintenance · Token sweeper | `maintenance-token-sweeper.yml` | every 15 minutes, manual | Deletes per-run tokens of finished runs and expired ones, then ends temporary settings (test identity out of the Allow policies with its sessions revoked, Bot Fight Mode on). |
| Release candidate (reusable) | `release-candidate.yml` | called by CI | Checks Turso usage first (`scripts/cicd/turso-usage.mjs`: stops at 80% of the Free plan's rows read, rows written or storage, summed over the rc and production databases' own usage, read with a read-only token pinned to the `default` group), then resets the release candidate Turso database (drops every object), deploys rc, then runs integration, `e2e-turso`, `e2e-oauth2` (normal) and `e2e-oauth2` (S2 drill), and, only when every job passed, appends the release-candidate record (bundle sha256, run) to the commit's evidence note and checks the commit now passes the promotion gate. CI calls it in the `pmcp-release-candidate` concurrency group: one release candidate at a time, a newer one waits. |
| Integration (reusable) | `integration.yml` | called | Read-only credential probe and functional regression against the release candidate database. |
| E2E · OAuth2 (reusable) | `e2e-oauth2.yml` | called, mode `normal` or `s2-drill` | Signs in to the release candidate as the test identity with the email PIN from Gmail (`scripts/e2e-oauth2/`): discovery, client registration, consent, code exchange, the Access assertion's Gmail email claim, real MCP calls (`initialize`, `tools/list`, `tools/call`), refresh, revocation and rejection (S1–S6), sanitized evidence appended to the commit's note. A Linux recovery job holds the run's Cloudflare token, checks the stage against `cicd/cloudflare.json` before sign-in and before the code exchange, and answers the Windows controller's requests over commit statuses; the controller holds no Cloudflare credential. The test identity's admission and Bot Fight Mode off are temporary, ended by the final restore job or the sweeper. Each run holds the `pmcp-cloudflare` concurrency group. |
| E2E · Turso (reusable) | `e2e-turso.yml` | called | Commit-loss acceptance against the release candidate database. `network-failure` is not run: its outcome is the accepted abandoned-session availability risk, which forbids repeating identical fault injection. |
| Maintenance · Dependency lockfile update | `maintenance-dependency-lockfile.yml` | push to `package.json` or workspace file | The only lockfile generator; audits and commits `pnpm-lock.yaml`. |
| Maintenance · Workflow history cleanup | `maintenance-workflow-history.yml` | called by every workflow; on their completion | Keeps the four newest application runs. |

Live tests use only the release candidate database: `scripts/cicd/test-database.mjs` gives its host and every live Turso script refuses any other, production included. The release candidate blocks run inside CI after the evidence note is recorded. `e2e-oauth2` refuses a commit without a passing [CI evidence note](#ci-evidence) and signs in only to the release candidate, never production.

## Deployment pipeline

- GitHub builds once ([#24](https://github.com/gunesis-game/pmcp/issues/24)). On successful `main` runs CI writes the [CI evidence note](#ci-evidence) and commits the [automatic patch version increment](directives.md#application-versioning-policy); the commit that needs no increment becomes the release candidate and is deployed to `rc` from its stored bundle. Workers Builds is unlinked (step 3).
- Production is deployed only by **Promote**, dispatched by the operator with a commit whose release candidate passed. The bundle is the one stored for that commit and must have the release candidate's sha256; the bundle cache keeps an entry for 7 days after its last use, so an older commit cannot be promoted and a newer release candidate is needed. **Rollback** returns production to an earlier promoted version. Neither rebuilds.
- Documentation-only paths are excluded from CI, version increments and Workers Builds; see [docs map — documentation-only paths](README.md#documentation-only-paths).
- Production configuration history: [Production Worker configuration](records/cloudflare-setup-2026-11-30-to-12-01.md#production-worker-configuration--initial-fail-closed-deployment), [runtime secret delivery](records/cloudflare-setup-2026-11-30-to-12-01.md#runtime-secret-delivery--completed-2026-12-01), [observability (Candidate D)](records/observability-phases-79-84.md#phase-84-operator-authorized-candidate-d-implementation--2026-12-02).

## CI evidence

GitHub keeps only the four newest completed workflow runs ([retention rule](directives.md#engineering-rules)), so a run URL stops working within a few pushes and must not be cited as the only evidence. After every other CI stage succeeds on `main`, the **Record evidence and version** stage appends a plain-text note to the exact tested commit under `refs/notes/ci-evidence`. The note records the commit, run URL and attempt, UTC time, Node and pnpm versions, the combined unit and integration test counts, the final line of the high-level dependency audit and the passed stages. Its format is defined once, in `scripts/ci/evidence-note.mjs`, which also checks it for the end-to-end workflows; only `PMCP CI evidence v2` notes qualify. If the note cannot be recorded, the run fails. The release-candidate pipeline appends `PMCP e2e-oauth2 evidence v1` records and, when every job passed, a `PMCP release-candidate evidence v1` record; Promote and Rollback append `PMCP promotion evidence v1` and `PMCP rollback evidence v1` records. Those formats and the promotion gate are defined in `scripts/cicd/promotion.mjs`.

The notes ref is not a branch. Pushing it never moves `main`, triggers no GitHub workflow or Workers Build, and does not affect the upload guard or the version increment. Notes are appended, never overwritten, and never force-pushed. The step uses `PMCP_REPO_WRITE_TOKEN` only in that step, like the version increment.

To read the evidence for a commit:

```sh
git fetch origin refs/notes/ci-evidence:refs/notes/ci-evidence
git notes --ref=ci-evidence show <commit>
git log --notes=ci-evidence -5   # recent commits with their evidence
```

When citing CI acceptance in a record or issue, cite the commit SHA and its evidence note; the run link may be added for convenience. Runs deleted before 2026-12-04 have no note; their summaries in [records](records/README.md) remain the only evidence.

## Historical setup evidence

The Cloudflare Free account verification and Managed OAuth integration prerequisite (2026-11-30) are recorded in [records/cloudflare-setup-2026-11-30-to-12-01.md](records/cloudflare-setup-2026-11-30-to-12-01.md). They are historical evidence, not current deployment status.
