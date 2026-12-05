# Decision register — binding decisions in force

> [Docs map](README.md) · [Directives](directives.md) · **Decisions** · [Status](status.md) · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** one table of every operator decision that currently constrains PMCP, with its status and a link to the verbatim record. Read before any security, provider, deployment, acceptance or product-policy work. The record text is authoritative; this table is a navigation summary and never amends a decision.

When a new binding decision is recorded: append the record to the newest file in [records/](records/README.md), then add or update its row here in the same commit.

## Provider and process

| Decision | Status | Record |
| --- | --- | --- |
| Provider non-contact and independent blocker resolution; Cloudflare and Turso fixed | In force | [directives](directives.md#provider-non-contact-and-independent-blocker-resolution-mandatory) |
| No Turso contact (2026-12-02) | In force | [record](records/risk-decisions-phases-68-77.md#binding-operator-restriction-no-turso-contact--2026-12-02) |
| No Cloudflare contact (Phase 85) | In force | [record](records/phase-85-registration-and-risk-acceptance.md#phase-85-binding-no-provider-contact-amendment--2026-12-03-sast) |
| Cloudflare-first OAuth direction; WorkOS excluded; no self-hosted authorization server | In force | [directives](directives.md#production-oauth-direction--cloudflare-first-mandatory) |
| Engineering rules, direct-to-main workflow, dependency and CI policy | In force | [directives](directives.md#engineering-rules) |
| CI workflow layout: Build → Unit → Integration → Record; manual E2E workflows gated on the CI evidence note; `CI` / `E2E · …` / `Maintenance · …` names; shared cached toolchain setup | In force | [record](records/ci-workflows-2026-12-05.md#workflow-structure-decision--2026-12-05) |
| Lockfile workflow dispatches CI for an empty audited commit; dispatched `main` CI runs record evidence, version and qualify uploads | In force | [record](records/ci-workflows-2026-12-05.md#empty-audited-commit-ci-dispatch--2026-12-05) |
| Product-first realignment: browser acceptance-tool development suspended (Phase 85) | In force except the approved Phase 86 Windows live workflow | [record](records/phase-85-synthetic-oauth-client.md#phase-85-product-first-engineering-realignment--2026-12-03-sast) |
| Retire suspended Phase 85 mock OAuth browser suite; preserve historical evidence | In force | [record](records/phase-86-89-oauth-revocation.md#operator-decision-retire-suspended-mock-oauth-browser-suite--2026-12-05), [#18](https://github.com/gunesis-game/pmcp/issues/18) |
| Documentation-only changes must not trigger CI or Worker builds | In force | [watch paths](records/cloudflare-access-acceptance-2026-12-02.md#deployment-watch-path-policy--2026-12-02), [CI trigger policy](records/phase-85-registration-and-risk-acceptance.md#phase-85-documentation-only-github-workflow-trigger-policy--2026-12-03-sast) |
| CI evidence is recorded as git notes on `refs/notes/ci-evidence` for each tested `main` commit; run links are not durable evidence; four-run retention unchanged | In force | [record](records/phase-86-89-oauth-revocation.md#ci-evidence-retention-decision--2026-12-04), [deployment](deployment.md#ci-evidence) |
| Claude uses the GitHub CLI. ChatGPT Codex may use local Git, the GitHub CLI, and the GitHub API. Other agents use GitHub MCP | In force | [directives](directives.md#engineering-rules), [record](records/phase-86-89-oauth-revocation.md#claude-github-tooling-decision--2026-12-05) |
| AI agents author and commit under their own identity, never the operator's name or email | In force; GitHub operations amended the same day | [directives](directives.md#ai-agent-commit-identity), [record](records/phase-86-89-oauth-revocation.md#ai-agent-commit-identity-decision--2026-12-05) |
| AI agents perform GitHub operations (pushes, issues, comments, edits) through the connected `gunesis-game-owner` account | In force | [directives](directives.md#ai-agent-commit-identity), [record](records/phase-86-89-oauth-revocation.md#ai-agent-github-account-decision--2026-12-05) |
| package.json is the sole application version authority; automatic patch versioning | In force; end-to-end qualification pending | [directives](directives.md#application-versioning-policy), [#8](https://github.com/gunesis-game/pmcp/issues/8) |

| Phase 86 Windows hosted live acceptance; manual on demand | In force; development approved, live execution gated; D2 Option B supersedes account-credential route | [current execution directive](directives.md#current-phase-86-execution-specification-binding), [Windows amendment](records/phase-86-89-oauth-revocation.md#operator-approved-windows-hosted-live-acceptance-amendment--2026-12-04) |

| Phase 86 D2 Option B: reject hosted account-wide sign-in credentials; evaluate safer authentication | In force; replacement selected as email PIN (D2); qualification pending | [record](records/phase-86-89-oauth-revocation.md#phase-86-d2-option-b--2026-12-05) |
| Phase 86 D2: native email PIN with dedicated Gmail mailbox, replacing sole principal | Email PIN login in force; replacement superseded; the workflow identity is an ordinary identity | [record](records/phase-86-89-oauth-revocation.md#phase-86-d2-email-pin-identity-migration--2026-12-05) |
| Phase 86 D3: scoped recovery credential | Reuse until expiry while valid and correctly scoped. Replace sooner if exposure is suspected or permissions change. Individual Access App Admin on PMCP only, plus account Access: Organizations Write and Access: Users Read. Independent recovery runner only. | [Reuse amendment](records/phase-86-per-identity-revocation-2026-12-05.md#d3-recovery-token-reuse-and-rotation--2026-12-05) · [Scope](records/phase-86-per-identity-revocation-2026-12-05.md#per-identity-s1s3-decision--2026-12-05) |
| Phase 86 D1: retain the exact PMCP loopback callback and reusable on-demand workflow | Operator approved the exact callback alongside both existing HTTPS callbacks. First `signin` run approved after prerequisites pass | [record](records/phase-86-89-oauth-revocation.md#phase-86-d1-callback-retention-and-first-signin-approval--2026-12-05) |
| Phase 86 two admitted identities (operator and workflow identity); S1–S3 reinstated; Phase 86 test setup permanent | S1–S3 reinstatement and permanence in force; the principal lists were removed by Access policy membership; live runs blocked until S1–S3 implemented | [record](records/phase-86-89-oauth-revocation.md#phase-86-two-principal-decision-and-s1s3-reinstatement--2026-12-05) |
| Phase 86 per-identity S1–S3: `revoke_user` for the workflow identity is the revocation under test; session lists identify and confirm; operator identity's sessions read before and after as the non-interference control; workflow identity admitted by the PMCP application only | In force; implementation pending in #5 and #20 | [record](records/phase-86-per-identity-revocation-2026-12-05.md#per-identity-s1s3-decision--2026-12-05) |
| Phase 86 controller requests revocation from the recovery runner through commit statuses (live job only gains `statuses: write`); acknowledgement read from the recovery job step; timing contract unchanged | In force; implementation pending in #20 | [record](records/phase-86-per-identity-revocation-2026-12-05.md#controller-revocation-request-channel--2026-12-05) |
| Phase 86 separate read-only preflight token: Workers Scripts Read, account-wide Access: Apps and Policies Read and Access: Identity Providers Read, `phase86-live` secret for the preflight snapshot and live controller jobs only (never the recovery credential on the live runner); S1 check that no other Access application admits the workflow identity fails closed | In force; token provisioned 2026-12-05 ([#22](https://github.com/gunesis-game/pmcp/issues/22)) | [record](records/phase-86-per-identity-revocation-2026-12-05.md#phase-86-preflight-read-credential--2026-12-05), [identity-provider read](records/phase-86-per-identity-revocation-2026-12-05.md#preflight-token-identity-provider-read--2026-12-05), [live runner](records/phase-86-per-identity-revocation-2026-12-05.md#preflight-token-on-the-live-runner--2026-12-05) |
| Phase 86 approved preflight values are a per-run snapshot: read by the preflight job, shown in the run summary, approved by the operator's `phase86-live` review of the live and recovery jobs; no environment variables or new credential | In force; snapshot job and `signin` wiring built, `signin`/`live` still refused until #20 completes | [record](records/phase-86-per-identity-revocation-2026-12-05.md#per-run-approved-preflight-snapshot--2026-12-05) |
| Phase 86 S6 disclosure review is the operator's review of the fixed evidence field list (client ID included); each `live` run's reduced record is published automatically to the run summary and the commit's evidence note, pass or fail; acceptance stays a separate review | In force; projection and **Record live evidence** job built | [record](records/phase-86-per-identity-revocation-2026-12-05.md#s6-disclosure-review-by-fixed-field-list--2026-12-05) |
| The Phase 86 workflow's Gmail identity is an ordinary identity with no special treatment in Cloudflare or PMCP | In force; preflight checks the exact approved admitted list | [record](records/phase-86-89-oauth-revocation.md#workflow-identity-is-an-ordinary-identity--2026-12-05) |
| Access policy is the sole membership decision; every admitted identity reads and writes; Worker principal lists removed | In force; adding or removing a person is a Cloudflare Access policy change only | [record](records/phase-86-89-oauth-revocation.md#access-policy-membership-decision--2026-12-05) |

| Acceptance execution exclusively via automated repeatable manually triggered GitHub workflows; no operator-device tests | In force; ordinary synthetic CI unchanged | [record](records/phase-86-89-oauth-revocation.md#operator-decision-github-only-automated-acceptance--2026-12-05) |

## Security and identity

| Decision | Status | Record |
| --- | --- | --- |
| Identity-based repository-wide read/write permissions (Cloudflare authorization model, 2026-11-30) | Amended 2026-12-05: Access policy membership grants read and write to every admitted identity | [spec/security.md](../spec/security.md#approved-cloudflare-authorization-model--2026-11-30) |
| Approved initial identity grants (single principal) | Superseded 2026-12-05 by Access policy membership | [record](records/cloudflare-setup-2026-11-30-to-12-01.md#approved-initial-identity-grants--2026-12-01) |
| Every PMCP identity is a Gmail address; assertions without a Gmail `email` claim are rejected; the Access Allow policy holds only Gmail email includes | In force; live presence of the `email` claim unverified | [record](records/phase-86-89-oauth-revocation.md#gmail-identity-requirement--2026-12-05) |
| Trust Turso-managed session routing within the official SDK | In force | [record](records/cloudflare-setup-2026-11-30-to-12-01.md#approved-turso-provider-routing-trust--2026-12-01) |
| Effective OAuth callback permissions (loopback/localhost disabled, exact redirect allowlist) | In force | [record](records/observability-phases-79-84.md#phase-79-effective-oauth-callback-permissions--2026-12-02) |
| Observability Candidate D: invocation logs disabled, query-string redaction kept | In force | [record](records/observability-phases-79-84.md#phase-84-operator-authorized-candidate-d-implementation--2026-12-02) |
| Bounded residual risk: one acceptance-test OAuth client may stay registered | In force | [record](records/phase-85-registration-and-risk-acceptance.md#phase-85-bounded-residual-registration-state-risk-acceptance--2026-12-03-sast) |
| Bounded residual risk: one short-lived PKCE authorization code in browser history | In force | [record](records/phase-85-registration-and-risk-acceptance.md#phase-85-bounded-callback-authorization-code-confidentiality-risk-acceptance--2026-12-03-sast) |
| Phase 76: live OAuth revocation and revoked-credential rejection mandatory | Reinstated 2026-12-05: a second admitted identity was approved, so S1–S3 are mandatory again; S1–S3 redefined per identity the same day ([record](records/phase-86-per-identity-revocation-2026-12-05.md#per-identity-s1s3-decision--2026-12-05)) | [record](records/risk-decisions-phases-68-77.md#phase-76-binding-operator-decision-retain-live-oauth-revocation-requirements--2026-12-02) |
| Phase 86 scheduler dispatch tolerance: maximum 250 ms; hard deadlines unchanged | In force | [record](records/phase-86-89-oauth-revocation.md#phase-86-scheduler-dispatch-tolerance--2026-12-04) |
| Phase 86: single-principal OAuth revocation rescoping (S1 suspended, S2/S3 replaced, S4/S5 mandatory, S6 reduced) | No longer applies: second principal added 2026-12-05, S1–S3 reinstated | [record](records/phase-86-89-oauth-revocation.md#phase-86-binding-operator-approved-single-principal-oauth-revocation-rescoping--2026-12-03), [#5](https://github.com/gunesis-game/pmcp/issues/5) |

## Risk acceptances and product policy

| Decision | Status | Record |
| --- | --- | --- |
| Phase 73 consolidated acceptance decision register | Historical register; rows updated by Phases 74–86 | [record](records/risk-decisions-phases-68-77.md#phase-73-consolidated-acceptance-decision-register--2026-12-02) |
| Phase 74: abandoned-session availability risk accepted | Gate closed by amendment | [record](records/risk-decisions-phases-68-77.md#phase-74-binding-operator-approved-abandoned-session-availability-risk-amendment--2026-12-02) |
| Phase 75: financial risk accepted; no paid resources, overages or payment methods | Gate closed by amendment | [record](records/risk-decisions-phases-68-77.md#phase-75-binding-operator-approved-financial-risk-amendment--2026-12-02) |
| Initial-release product policies: empty collections allowed, all revisions retained, exact origins preserved | In force | [record](records/product-corrections-2026-12-03.md#binding-initial-release-product-policies--2026-12-03) |

## Production activation

Production activation is **prohibited** until all applicable acceptance gates are satisfied and the operator gives separate explicit activation authorization. Keep both activation gates and `PMCP_FREE_TIER_VERIFIED=false`. Tracked in [#7](https://github.com/gunesis-game/pmcp/issues/7) and [#8](https://github.com/gunesis-game/pmcp/issues/8); the security gate is [#5](https://github.com/gunesis-game/pmcp/issues/5).
