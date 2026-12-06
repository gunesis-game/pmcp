# Decision register — binding decisions in force

> [Docs map](README.md) · [Directives](directives.md) · **Decisions** · [Status](status.md) · [Architecture](architecture.md) · [Deployment](deployment.md) · [Records](records/README.md)

**Purpose:** every operator decision that currently constrains PMCP, stated once, in its current form. Read it before security, provider, deployment, acceptance or product-policy work. The standing engineering rules are in [directives](directives.md).

Superseded decisions are not listed. The full wording of decisions made before the [#24](https://github.com/gunesis-game/pmcp/issues/24) CI/CD (2026-12-06 and earlier) is kept in the [record archive](https://github.com/gunesis-game/pmcp/tree/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records) at the commit before the 2026-12-06 cleanup. A new decision changes this page in the same commit; a decision with lasting context also gets an entry in [records](records/README.md).

## Providers and process

| Decision | Since | Source |
| --- | --- | --- |
| Cloudflare and Turso are fixed providers and are never contacted (no support, tickets, emails or forum posts). Blockers are resolved by independent research within the existing architecture | 2026-12-02 | [directives](directives.md#provider-non-contact-and-independent-blocker-resolution-mandatory) |
| Production OAuth is Cloudflare Access Managed OAuth. No self-hosted authorization server; WorkOS and other providers excluded | 2026-11-30 | [directives](directives.md#production-oauth--cloudflare-access-managed-oauth-mandatory) |
| Canonical CI/CD ([#24](https://github.com/gunesis-game/pmcp/issues/24)): every change to code, Cloudflare, Turso or tokens runs through a workflow; GitHub builds once and Cloudflare receives deploys only through its API; release candidate and production are separate deployments with separate Turso databases; tests are the approval; production changes only through the manual promotion, which is refused without complete release-candidate evidence | 2026-12-06 | [directives](directives.md#canonical-cicd-binding), [record](records/cicd-pipelines-2026-12-06.md#canonical-cicd-approval--2026-12-06) |
| The only GitHub secrets are `CLOUDFLARE_MASTER_TOKEN`, `PMCP_REPO_WRITE_TOKEN`, `TURSO_AUTH_TOKEN`, `TURSO_READ_ONLY_AUTH_TOKEN`, `PMCP_GMAIL_APP_PASSWORD` and `TURSO_PLATFORM_API_TOKEN` (read-only, `default` group, usage check only). No GitHub variables or environments. Turso database tokens are long-lived group tokens; the application accepts distinct read-write and read-only credentials of the same database or group | 2026-12-06 | [secrets](records/cicd-pipelines-2026-12-06.md#github-secrets-reduced-to-five--2026-12-06), [sixth secret](records/cicd-pipelines-2026-12-06.md#sixth-secret-turso-usage-check--2026-12-06), [group tokens](records/cicd-pipelines-2026-12-06.md#turso-group-credentials-accepted--2026-12-06) |
| Cloudflare settings are permanent or temporary as `cicd/cloudflare.json` declares. Temporary ones (the test Gmail address in the release candidate's Allow policy, Bot Fight Mode off, per-run tokens) exist only while a run needs them and are restored by an `always()` job or the token sweeper | 2026-12-06 | [record](records/cicd-pipelines-2026-12-06.md#permanent-and-temporary-cloudflare-configuration--2026-12-06), [test address](records/cicd-pipelines-2026-12-06.md#test-gmail-address-in-the-policy-only-during-e2e--2026-12-06) |
| One Cloudflare master token mints short-lived per-run tokens by profile; nothing else holds a long-lived Cloudflare token | 2026-12-06 | [record](records/cicd-pipelines-2026-12-06.md#cloudflare-master-token-created--2026-12-06) |
| Every release candidate runs both `e2e-oauth2` modes (normal and S2 drill), and the promotion requires both | 2026-12-06 | [record](records/cicd-pipelines-steps-5-7-2026-12-06.md#both-oauth-runs-on-every-release-candidate--2026-12-06) |
| CI evidence is a git note on `refs/notes/ci-evidence` for each tested `main` commit; run links are not durable evidence; every workflow ends with the history cleanup, which keeps that workflow's four newest successful or failed runs and touches no other workflow | 2026-12-04 | [deployment](deployment.md#ci-evidence) |
| Documentation-only changes do not trigger CI or a version increment | 2026-12-03 | [docs map](README.md#documentation-only-paths) |
| Engineering rules: direct-to-`main` commits, dependency age and audit policy, lockfile workflow, workflow layout and history cleanup | 2026-12-05 | [directives](directives.md#engineering-rules) |
| `package.json` is the only application version; CI increments the patch version; the promotion tags `v<version>` | 2026-12-04 | [directives](directives.md#application-versioning) |
| Claude uses the GitHub CLI; ChatGPT Codex may use local Git, the GitHub CLI and the GitHub API; other agents use GitHub MCP | 2026-12-05 | [directives](directives.md#engineering-rules) |
| AI agents commit under their own identity, never the operator's, and perform GitHub operations through the connected `gunesis-game-owner` account | 2026-12-05 | [directives](directives.md#ai-agent-identity) |
| Records may be deleted when they no longer serve the current state; Git history is the archive | 2026-12-06 | [docs map](README.md#editing-rules) |

## Security and identity

| Decision | Since | Source |
| --- | --- | --- |
| One shared knowledge repository: `pmcp:read` reads everything, `pmcp:write` writes everything; no per-collection access control and no security records in Turso | 2026-11-30 | [spec/security.md](../spec/security.md#approved-cloudflare-authorization-model--2026-11-30) |
| The stage's Cloudflare Access Allow policy is the only membership list; every admitted identity reads and writes; the Worker holds no principal list | 2026-12-05 | [spec/security.md](../spec/security.md#approved-cloudflare-authorization-model--2026-11-30) |
| Every identity is a Gmail address. The Worker rejects assertions without a Gmail `email` claim; Allow policies contain only Gmail email includes. Sign-in is Cloudflare's email one-time PIN | 2026-12-05 | [spec/security.md](../spec/security.md#cloudflare-production-authentication-integration) |
| The `e2e-oauth2` test identity is an ordinary identity with no special treatment in Cloudflare or PMCP; it is admitted only by the release candidate's policy, only during a run | 2026-12-06 | [record](records/cicd-pipelines-2026-12-06.md#test-gmail-address-in-the-policy-only-during-e2e--2026-12-06) |
| OAuth callbacks: exactly Cloudflare's shared callback, the dashboard callback and the PMCP loopback callback `http://127.0.0.1:53635/pmcp-oauth/callback`; any-localhost and any-loopback stay off | 2026-12-05 | `cicd/cloudflare.json` |
| Trust Turso-managed session routing within the official SDK | 2026-12-01 | archive |
| Observability: invocation logs off, query-string redaction on | 2026-12-02 | `scripts/cicd/deploy.mjs` |
| Accepted residual risks: one acceptance-test OAuth client may stay registered; one short-lived PKCE authorization code may stay in browser history | 2026-12-03 | archive |

### OAuth revocation acceptance (S1–S6)

Live OAuth revocation and revoked-credential rejection are mandatory and are checked on every release candidate by `e2e-oauth2` ([design](records/cicd-pipelines-steps-5-7-2026-12-06.md#e2e-oauth2-design--2026-12-06)). They were first accepted live on 2026-12-06. Per identity, under one Access application:

- **S1, identification.** Each credential belongs to exactly one admitted identity. The test identity's sessions are read before and after issuance: after issuance a session for the application appears, and the run creates none for any other identity. No other Access application admits the test identity (fails closed). Limitation: clients of one identity cannot be told apart.
- **S2, recovery from an unknown grant.** On an ambiguous issuance all issuance stops and `revoke_user` is called once for the test identity; after the documented 1-minute bound plus a margin, the identity has no session. No retries. A failed or unclear result triggers app-wide `revoke_tokens`. S2 must be seen running: the S2 drill exchanges a code, discards the grant and passes only as that drill.
- **S3, revocation.** `revoke_user` for the test identity is the revocation under test; app-wide `revoke_tokens` is the pre-authorized containment. Other identities' sessions are read before and after as the non-interference control.
- **S4, access token rejection.** The exact original access token is rejected at every probe after revocation.
- **S5, refresh token rejection.** The single redemption of the unused original refresh token is rejected.
- **S6, evidence.** Each run's reduced record goes to the run summary and the commit's evidence note, pass or fail. Its fixed field list (client ID included) is the approved disclosure review; changing a field or how it is reduced needs a new review. No email addresses or raw credentials.

The issuance budget, the probe timing, the 250 ms maximum dispatch tolerance and genuine provider responses are part of the requirement; synthetic success is not acceptance. The sign-in runner holds no Cloudflare credential and no account-wide sign-in credential.

## Risk acceptances and product policy

| Decision | Since | Source |
| --- | --- | --- |
| Abandoned-session availability risk accepted; identical fault injection is not repeated (`e2e-turso` does not run the network-failure mode) | 2026-12-02 | archive |
| Financial risk accepted within Free plans: no paid resources, overages, plan upgrades or payment methods | 2026-12-02 | [directives](directives.md#engineering-rules) |
| Initial-release product policies: empty collections allowed, all revisions retained, exact origins preserved | 2026-12-03 | [architecture](architecture.md) |
| Rate limits and budgets are instance-local in each Worker isolate; no shared counter infrastructure | 2026-11-30 | [directives](directives.md#engineering-rules) |
