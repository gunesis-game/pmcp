# Canonical CI/CD pipelines, steps 5 to 7 (2026-12-06 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Continues [Canonical CI/CD pipelines (2026-12-06 onward)](cicd-pipelines-2026-12-06.md), which reached the 40 KB limit after step 4: the build of [#24](https://github.com/gunesis-game/pmcp/issues/24) steps 5 to 7.

## Step 5 started: tokens and e2e-oauth2 — 2026-12-06

**Context.** Step 4 passed end to end (CI run 47658160742). The operator directed: "Yes, start step 5". #24 step 5: `tokens` and `e2e-oauth2` against the release candidate, with the gate removed; `e2e-cloudflare-oauth.yml` and `diagnose-phase86-recovery.yml` deleted in the same step.

**Gate removed.** `PMCP_FREE_TIER_VERIFIED` is gone from the Worker ingress, the portable Worker composition, the local executable, `wrangler.json` and the tests. The release candidate now answers authenticated MCP calls behind Access. Production has no deployment (Cloudflare [clean slate](cicd-pipelines-2026-12-06.md#cloudflare-clean-slate--2026-12-06)) and no workflow deploys it: CI calls `deploy` with `rc` only, and the promotion that may deploy production is step 6.

**Survey of the Phase 86 machinery.** The live run is tied to production and to the closed gate: the resource (`pmcp.gunesis.net`), the Access team domain and the callback are constants in `tests/fixtures/phase86-client-wire.mjs`; a token's admission is proved by the gated Worker's 503 (`worker-admitted` in `phase86-provenance.mjs`); the expected configuration is an operator-approved snapshot from two `phase86-live` reviews; the Cloudflare credentials are the three Phase 86 secrets. `e2e-oauth2` keeps the S1–S6 checks and timing and changes those four: stage values from `cicd/cloudflare.json`, admission proved by a real MCP `initialize` and tool calls, expectations from the config file and the deploy just made (tests are the approval), and per-run tokens minted from the master token.

## Both OAuth runs on every release candidate — 2026-12-06

**Question.** #24 requires every release candidate's evidence to include "`e2e-oauth2` passed with every check observed (S1–S6, Gmail claim, MCP calls)". The [S2 decision](phase-86-live-runs-2026-12-06.md#s2-must-run-in-a-live-run--2026-12-06) accepts S2 only from a live run with a real ambiguous issuance that the recovery runner clears; a normal run uses its grant for S3–S5 and cannot show S2. The agent offered: both runs on every release candidate (a normal run for S1 and S3–S5, then the S2 drill), or the normal run only with S2 left as accepted on 2026-12-06, which would weaken the per-commit evidence.

**Decision.** The operator chose: "Yes, both runs". Every release candidate runs `e2e-oauth2` twice, one after the other: the normal run, then the S2 drill. Its evidence is complete only when both pass. The Stage 3 runner-loss drill was a one-off qualification and is not carried into `e2e-oauth2`.

## e2e-oauth2 design — 2026-12-06

Binding for step 5; it carries the Phase 86 S1–S6 checks, their timing and their evidence fields unchanged unless stated.

- **Place in the pipeline.** `release-candidate.yml`: … → `e2e-turso` → `e2e-oauth2` (normal) → `e2e-oauth2` (S2 drill). Each calling job holds the `pmcp-cloudflare` concurrency group for its whole run, so no deploy, configuration run or sweeper changes Cloudflare or ends the temporary settings under a sign-in; jobs inside `e2e-oauth2.yml` do not take that group.
- **Two jobs per run, as in Phase 86.** The Windows **controller** signs in, exchanges the code, makes the MCP calls and probes, and refreshes. It holds the Gmail app password and `GITHUB_TOKEN` (`statuses: write`, `actions: read`) and **no Cloudflare credential**. The Linux **recovery** job mints its own per-run token (`oauth-recovery` profile) and does every Cloudflare read and change: the preflight, S1, the S3 revocation, the S2 fallback, containment, and the temporary settings.
- **Requests over the commit-status channel.** The controller asks the recovery job for: the preflight before sign-in, the preflight before the code exchange, S1 (issued session) and S3 (revoke). Each request is a pending commit status on the commit under test whose context names the run mode; the acknowledgement is the matching recovery step's outcome. Before, the controller ran the preflight itself with the Phase 86 read token.
- **Preflight (replaces the operator-approved snapshot; tests are the approval).** Expected state comes from `cicd/cloudflare.json` and the deploy just made: the stage's Access application equals `desiredApplication` (Managed OAuth and dynamic registration on, any-localhost and any-loopback off, exactly the configured callbacks, one-time PIN only); its Allow policy admits exactly the configured members plus the test identity; no other Access application admits the test identity; one Worker deployment at 100% whose version is annotated with the commit under test and carries the stage's resource, issuer and audience; workers.dev and previews off; this commit has its CI evidence note. `main` may move during a release candidate, so the old "`main` equals this commit" check is replaced by the version annotation.
- **Identity.** The controller signs in as the test identity from `cicd/cloudflare.json` (`temporary.test_identity`), the operator's members are the non-interference control.
- **Temporary settings.** The recovery job's arm step adds the test identity to the stage's Allow policy and turns Bot Fight Mode off; its always-run last steps, then a final job (`cloudflare-config.mjs restore`, the `cloudflare-config` token profile), then the sweeper, remove the test identity, revoke its sessions and turn Bot Fight Mode on, and delete the run's tokens.
- **Real MCP calls.** A token is admitted when the Worker answers a real MCP `initialize` (HTTP 200, JSON-RPC result from server `pmcp`), replacing the gated Worker's 503. After the baseline, within its 60-second budget, the controller calls `tools/list` (the five tools) and `tools/call` `search_guide`; S3 probes stay `initialize` calls.
- **Gmail claim.** The live run checks the Access application token's email claim after the callback and before the exchange, as the Stage 3 sign-in qualification did.
- **S2 drill.** The second run exchanges the code and discards the grant (`ambiguous_issuance`); the recovery job finds no clean completion and performs S2. The run passes only as that drill.
- **Evidence.** Each run's reduced S6 record goes to the run summary and the commit's evidence note, pass or fail, with the run mode.
- **Context checks.** Entry checks accept CI's push to `main` for the release candidate (no longer only a manual dispatch and first attempt); a re-run uses its own attempt's jobs and statuses.

## e2e-oauth2 built — 2026-12-06

**Built.** `.github/workflows/e2e-oauth2.yml` (called twice by `release-candidate.yml`, modes `normal` and `s2-drill`) and `scripts/e2e-oauth2/`: `stage.mjs` (stage values from `cicd/cloudflare.json`, refuses production), `channel.mjs` (the commit-status channel), `preflight.mjs` (the checks of the design entry above), `recovery.mjs` (arm, S1 baseline, request service, watch, non-interference, S2 fallback and containment, S6 digest), `controller.mjs` (the Windows sign-in, which refuses any Cloudflare variable) and `verdict.mjs` (the checks each mode must show in its note). Two token profiles were added to `cicd/cloudflare.json`: `oauth-arm` and `oauth-recovery`. The Phase 86 sign-in, exchange, probe and evidence modules are kept and take the stage, the run's audience and the MCP calls.

**Deleted.** `e2e-cloudflare-oauth.yml`, `diagnose-phase86-recovery.yml`, the Phase 86 entry, preflight, snapshot, observation, recovery-job, channel, Bot Fight Mode, dry-run and offline scripts, `scripts/ci/require-phase86-main.ps1`, and their tests and fixtures. The three Phase 86 secrets and the operator manual stay until step 7 retires them.

**Not yet observed.** The first live runs happen in the release candidate of the commit that carries this change; the step passes only when both modes pass there.

## Step 5 passed: both e2e-oauth2 runs on the release candidate — 2026-12-06

**Result.** CI run 47664724761 (commit `7073295`) passed every job: build, unit and integration tests, the evidence note, then the release candidate's usage check, reset, deploy, `integration`, `e2e-turso`, `e2e-oauth2` normal and the S2 drill, each with its restore job. The normal run's verdict: "Every normal check observed." (controller outcome `pass`: discovery, client registration, email PIN sign-in, consent, the Access assertion's Gmail `email` claim, code exchange, real MCP `initialize`, `tools/list` and `tools/call`, S1 and S3–S5). The drill's verdict: "Every s2-drill check observed." (controller `ambiguous-issuance` as induced, recovery S2 `cleared`). The Gmail claim on the Managed OAuth assertion is now observed live.

**Three live findings, each fixed before the next run.**
- Run 47661383379 (`3600661`): the baseline `initialize` was classed unexpected. Worker logs (read through the Cloudflare connector) showed the request reached the MCP SDK, which answers as one SSE event even in JSON response mode. The client now reads a single `data:` event and sends `MCP-Protocol-Version` (`7d28144`).
- Run 47662360953 (`7d28144`): the HTTPS sender's header allowlist refused `MCP-Protocol-Version`. It now allows it on requests to the resource only (`178638c`); a unit test sends the client's own MCP headers through the sender.
- Run 47663270063 (`178638c`): the normal run passed, the first full live pass; the drill failed (`consent-page-status-4xx`, `authorization-reopen-login-required`). The Access login log showed the drill's PIN login allowed at 14:59:54, 58 s after the normal run's restore revoked the test identity's sessions at 14:58:56; the session was gone within seconds. The arm job now waits `identityClearanceMs` (75 s, the bound the scripts already use for per-user revocation) before any Cloudflare call (`7073295`), with a unit test. That a sign-in inside the bound loses its session is the agent's inference from these logs, not a provider statement.

**Next.** Step 6: promotion, rollback and the production smoke check. No production deployment before it.

## Step 6 started: promote, rollback and production smoke check — 2026-12-06

**Context.** Step 5 passed (CI run 47664724761). The operator directed: "Yes, start step 6". #24 step 6: `promote`, rollback and the production smoke check; the first promotion takes production live.

**Built.**
- **Release-candidate record.** The release-candidate pipeline's last job, which runs only when every earlier job passed, appends `PMCP release-candidate evidence v1` to the commit's evidence note: the run, the deployed bundle's sha256 and the list of passed jobs. It then checks that the commit passes the promotion gate.
- **Promotion gate** (`scripts/cicd/promotion.mjs gate`). It requires, for the exact commit: a qualifying CI record (build, unit and integration tests, clean audit); a release-candidate record; and `e2e-oauth2` normal and S2-drill records from that release-candidate run, each with every check of its mode (`verdict.mjs`). It names whatever is missing and passes the tested bundle's sha256 on. No person inspects evidence (#24 principle 4).
- **`promote.yml`** (manual, `main`, commit input): gate; production must match `cicd/cloudflare.json` (`cloudflare-config.mjs check production`, in the `pmcp-cloudflare` group because Bot Fight Mode is zone-wide); `deploy production` with the release candidate's sha256, refused before the schema step for any other bundle; promotion record on the commit; tag `v<package.json version>`, refused before deploying if the tag names another commit.
- **Smoke check**, the same for `rc` and `production`, read-only: Access answers in front of the Worker; Access's discovery metadata (`/.well-known/cloudflare-access-protected-resource/mcp`) names the stage resource and the team domain; and the active deployment is the commit's version alone at 100%, bound to the stage resource, with workers.dev and previews off. No sign-in, no writes. Every release candidate now runs it against `rc` before it is used on production.
- **`rollback.yml`** (manual, `main`, optional commit): redeploys an earlier production Worker version at 100%, which is the exact bundle and bindings it was promoted with. The target is the commit given, or else the newest earlier promoted version that production was not rolled back from. The target must carry a promotion record. The production schema must equal the target's, compared in a read transaction (`database-schema.mjs production verify`); rollback never changes data or schema. The target is chosen again under the Cloudflare concurrency group before the switch. After the smoke check, a rollback record goes on the commit left.

**Limits.** The bundle cache keeps an entry for 7 days after last use, so an older release candidate cannot be promoted. Rollback cannot be exercised before production has two promoted versions. A rolled-back version keeps the Turso secrets it was deployed with. The configuration check mints the `cloudflare-config` profile, which can write, to run a plan.

**Before the first promotion.** Production has no Cloudflare configuration since the [clean slate](cicd-pipelines-2026-12-06.md#cloudflare-clean-slate--2026-12-06): Configure Cloudflare must apply `production` first, or the gate's configuration check refuses. The production Turso database's schema is checked at deploy: it must be empty or equal to the bundled schema.

## First release-candidate record — 2026-12-06

CI run 47667485877 (commit `25c1e60`, which needed no version increment and so is its own release candidate) passed every job. The new smoke check passed on `rc`: Access answered 401 with a challenge (after one Bot Fight Mode challenge while the setting took effect); the discovery metadata at `/.well-known/cloudflare-access-protected-resource/mcp` named `https://pmcp-rc.gunesis.net/mcp` and `black-surf-581c.cloudflareaccess.com`; and version `d3d730f0-6cdd-48ce-8ce9-689ddc4ccddc` of the commit was active at 100% with workers.dev off. The release-candidate record (bundle sha256 `be79e87686c7e2b47c896cc21e51ba58a23dfe0609affeafcf814cb0437f0cb9`) was appended, and the promotion gate accepted the commit. `25c1e60` is the first commit eligible for promotion.
