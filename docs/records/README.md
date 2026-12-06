# Decision and evidence records

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Status](../status.md)

**Purpose:** the complete, verbatim, chronological record of PMCP decisions and acceptance evidence. These files were split unchanged from the former `spec/operational-contract.md` on 2026-12-04; every former section anchor is preserved (old links resolve through the redirect stub at [spec/operational-contract.md](../../spec/operational-contract.md)).

Do not read these end to end. Use the [decision register](../decisions.md) to find the record you need.

| # | File | Covers | Size |
| --- | --- | --- | --- |
| 1 | [Storage, Turso and runtime implementation records (2026-11)](storage-and-runtime-2026-11.md) | Durable storage and zero-cost constraint, implementation slices, Turso session integration, database budgets, manual live Turso acceptance and hosted credential separation. | 33 KB |
| 2 | [Cloudflare execution model and setup records (2026-11-30 to 2026-12-01)](cloudflare-setup-2026-11-30-to-12-01.md) | Approved Cloudflare execution model, Free account verification, Managed OAuth prerequisite, authorization model, production Worker configuration, identity grants, live response-loss acceptance, Turso routing trust, secret delivery, billing and deployed configuration evidence. | 36 KB |
| 3 | [Cloudflare Access and Managed OAuth acceptance records (2026-12-02)](cloudflare-access-acceptance-2026-12-02.md) | Browser assertion acceptance, deployment watch-path policy, Phase 66 Managed OAuth/MCP connection acceptance and Phase 67 retirement. | 30 KB |
| 4 | [Risk decisions and route hardening, Phases 68–77 (2026-12-02)](risk-decisions-phases-68-77.md) | No-Turso-contact restriction, route hardening, Phase 73 decision register, binding Phase 74 availability, Phase 75 financial and Phase 76 revocation decisions, Phase 77 discovery. | 25 KB |
| 5 | [Callback permissions and observability, Phases 79–84 (2026-12-02)](observability-phases-79-84.md) | Effective OAuth callback permissions, Wrangler observability, query-string redaction and the Candidate C/D observability decisions. | 31 KB |
| 6 | [Phase 85 live OAuth acceptance-client probes (2026-12-02 to 2026-12-03)](phase-85-live-oauth-probes.md) | Independent OAuth acceptance-client feasibility, temporary synthetic browser handlers, admission diagnostics and their retirement. | 42 KB |
| 7 | [Phase 85 registration lifecycle and bounded risk acceptances (2026-12-03)](phase-85-registration-and-risk-acceptance.md) | Registration lifecycle and CORS preflight, documentation-only workflow trigger policy, binding no-provider-contact amendment, bounded registration-state and callback-code risk acceptances, genuine OAuth browser acceptance design. | 19 KB |
| 8 | [Phase 85 synthetic OAuth acceptance client (2026-12-03, suspended)](phase-85-synthetic-oauth-client.md) | CI acceptance of the mock OAuth/browser acceptance client (tests/mock-*), the engineering hold and the product-first realignment that suspended further browser-tool development. | 36 KB |
| 9 | [Product contract corrections and initial-release policies (2026-12-03)](product-corrections-2026-12-03.md) | Five-tool product corrections (issue #4), recovery acceptance reconciliation and the binding initial-release product policies. | 11 KB |
| 10 | [Phase 86–89 OAuth revocation rescoping and execution qualification (2026-12-03 onward)](phase-86-89-oauth-revocation.md) | Binding Phase 86 single-principal OAuth revocation amendment (issue #5), Phase 89 execution qualification, the Windows live acceptance amendment, AI-agent working rules (commit identity, GitHub tooling and account), read-only Cloudflare observations, the Phase 86 D1–D3 decisions, S1–S3 reinstatement, Access policy membership, the Gmail identity requirement and the ordinary workflow identity. Full; closed to new entries. | 40 KB |
| 11 | [CI workflow structure records (2026-12-05 onward)](ci-workflows-2026-12-05.md) | Workflow stages, names, test split, caching, the CI evidence note v2 and CI dispatch for empty audited commits. Active. | 6 KB |
| 12 | [Phase 86 per-identity revocation acceptance (2026-12-05 onward)](phase-86-per-identity-revocation-2026-12-05.md) | Per-identity S1–S3 criteria, D3 recovery credential scope and reuse policy, the workflow identity's application scope, Stage 3 qualification, enabling `live` and the first two `live` runs. Full; closed to new entries. | 40 KB |
| 13 | [Phase 86 live runs and S2 drill (2026-12-06 onward)](phase-86-live-runs-2026-12-06.md) | The requirement that S2 actually runs, the S2 drill and single-revoke recovery, and later `live` runs, including the first S2 drill run and S1–S6 live acceptance. Active. | 10 KB |
| 14 | [Canonical CI/CD pipelines (2026-12-06 onward)](cicd-pipelines-2026-12-06.md) | Approval of #24: workflows only, separate release candidate and production, tests as approval, promotion gate, master and per-run tokens; build steps. Active. | 7 KB |
| 15 | [Cloudflare configuration snapshot before the clean slate (2026-12-06)](cloudflare-snapshot-2026-12-06.md) | The complete PMCP Cloudflare configuration (zone, Bot Management, Access organization, identity providers, policy, Managed OAuth application, MCP server, Worker, Workers Builds, tokens) recorded before the #24 cleanup, for the workflows to recreate it | 8 KB |

## Rules

- **Append-only.** Never edit or delete a past entry; correct it with a new dated entry that references the earlier one.
- New entries go at the end of the newest file for their topic: CI workflows in [ci-workflows-2026-12-05.md](ci-workflows-2026-12-05.md), Phase 86 OAuth revocation in [phase-86-live-runs-2026-12-06.md](phase-86-live-runs-2026-12-06.md), CI/CD pipelines (#24) in [cicd-pipelines-2026-12-06.md](cicd-pipelines-2026-12-06.md). When that file passes about 40 KB, or a new phase starts, create a new file named `<topic>-<period>.md`, add the same header block, add it to this table and link it from [decisions.md](../decisions.md) if it contains a binding decision.
- A binding decision also needs a row in [decisions.md](../decisions.md). Open follow-up work goes into a GitHub issue, not into a record.
