# Current status

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · **Status** · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** what is live today and where open work is tracked. Keep this page short and current; it is not a backlog or a history.

## Live

| | Production | Release candidate |
| --- | --- | --- |
| Endpoint | `https://pmcp.gunesis.net/mcp` | `https://pmcp-rc.gunesis.net/mcp` |
| Worker | `pmcp` | `pmcp-rc` |
| Turso database | `pmcp` | `pmcp-rc` (reset on every release candidate) |
| Deployed by | Promote (manual), Rollback (manual) | CI on every push to `main` that needs no version increment |
| Access | Allow policy "PMCP Access" | Allow policy "PMCP RC Access", plus the test identity during `e2e-oauth2` |

Production went live on 2026-12-06 with the first promotion: `v0.1.7`, commit `25c1e60` ([record](records/cicd-pipelines-steps-5-7-2026-12-06.md#step-6-passed-production-live-with-the-first-promotion--2026-12-06)). The promoted commit's evidence note lists the CI, release-candidate, `e2e-oauth2` and promotion records; `git notes --ref=ci-evidence show <commit>` after fetching `refs/notes/ci-evidence`.

Every release candidate runs the full acceptance: build, unit and integration tests (Linux and Windows), deploy to `rc` with the read-only smoke check, integration tests and `e2e-turso` against the `rc` database, and both `e2e-oauth2` modes (S1–S6, the Gmail `email` claim and real MCP calls). The promotion gate refuses a commit without all of it ([decisions](decisions.md#oauth-revocation-acceptance-s1s6)).

## Open work

Tracked only in [GitHub issues](https://github.com/gunesis-game/pmcp/issues). The canonical CI/CD ([#24](https://github.com/gunesis-game/pmcp/issues/24)) is complete ([record](records/cicd-pipelines-steps-5-7-2026-12-06.md#step-7-passed-pre-24-leftovers-retired-24-complete--2026-12-06)).

Known limits:

- Rollback cannot be exercised until production has two promoted versions.
- The bundle cache keeps a release candidate's bundle for 7 days after last use; an older release candidate cannot be promoted.

## Do not reopen

Accepted work stays accepted without new material evidence: the five-tool product scope, the deployment boundary, OAuth revocation (S1–S6), the initial-release product policies and the accepted availability and financial risks ([decision register](decisions.md)). No Cloudflare or Turso correspondence, paid resources or billing changes. The direct HTTP knowledge API remains design-only ([transport status](architecture.md#public-boundary)); do not add another transport without explicit approval.
