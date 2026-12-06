# Canonical CI/CD pipelines, steps 5 to 7 (2026-12-06 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Continues [Canonical CI/CD pipelines (2026-12-06 onward)](cicd-pipelines-2026-12-06.md), which reached the 40 KB limit after step 4: the build of [#24](https://github.com/gunesis-game/pmcp/issues/24) steps 5 to 7.

## Step 5 started: tokens and e2e-oauth2 — 2026-12-06

**Context.** Step 4 passed end to end (CI run 47658160742). The operator directed: "Yes, start step 5". #24 step 5: `tokens` and `e2e-oauth2` against the release candidate, with the gate removed; `e2e-cloudflare-oauth.yml` and `diagnose-phase86-recovery.yml` deleted in the same step.

**Gate removed.** `PMCP_FREE_TIER_VERIFIED` is gone from the Worker ingress, the portable Worker composition, the local executable, `wrangler.json` and the tests. The release candidate now answers authenticated MCP calls behind Access. Production has no deployment (Cloudflare [clean slate](cicd-pipelines-2026-12-06.md#cloudflare-clean-slate--2026-12-06)) and no workflow deploys it: CI calls `deploy` with `rc` only, and the promotion that may deploy production is step 6.

**Survey of the Phase 86 machinery.** The live run is tied to production and to the closed gate: the resource (`pmcp.gunesis.net`), the Access team domain and the callback are constants in `tests/fixtures/phase86-client-wire.mjs`; a token's admission is proved by the gated Worker's 503 (`worker-admitted` in `phase86-provenance.mjs`); the expected configuration is an operator-approved snapshot from two `phase86-live` reviews; the Cloudflare credentials are the three Phase 86 secrets. `e2e-oauth2` keeps the S1–S6 checks and timing and changes those four: stage values from `cicd/cloudflare.json`, admission proved by a real MCP `initialize` and tool calls, expectations from the config file and the deploy just made (tests are the approval), and per-run tokens minted from the master token.
