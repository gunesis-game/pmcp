# Phase 86–89 OAuth revocation rescoping and execution qualification (2026-12-03 onward)

> **Decision record — verbatim, append-only history.** Moved unchanged from the former `spec/operational-contract.md` on 2026-12-04; section anchors are unchanged.
> Scope: Binding Phase 86 single-principal OAuth revocation amendment (issue #5) and Phase 89 execution qualification. Active.
> Current binding summary: [decision register](../decisions.md) · All records: [records index](README.md) · Docs map: [docs/README.md](../README.md)

### Phase 86 binding operator-approved single-principal OAuth revocation rescoping — 2026-12-03

**Operator decision:** Option B selected (operator selection recorded in [issue #5](https://github.com/gunesis-game/pmcp/issues/5#issuecomment-7393332542)). The operator explicitly stated: “I explicitly approve the Phase 86 single-principal OAuth revocation rescoping amendment as drafted in issue #5. Record it in the operational contract.” The optional operator browser Access session post-revocation control is accepted as drafted.

**Scope.** This narrowly supersedes Phase 76 for as long as PMCP has a single principal: exactly one Access Allow identity, and identical single-entry `PMCP_READ_PRINCIPALS` and `PMCP_WRITE_PRINCIPALS`. Phase 76 and the original S1–S3 criteria are kept as history: they are historically unmet, not passed. This is a risk-proportionality decision for a single-principal deployment. It is not proof of provider grant isolation, recovery or propagation behaviour. Research record: issues #5 and #9–#14.

- **S1 grant identification (#9):** suspended. A private, credential-free client inventory, kept outside Git, lists the MCP clients that hold grants.
- **S2 unknown-grant recovery (#10):** replaced by the ambiguous-issuance exception below.
- **S3 grant-specific revocation (#11):** replaced by application-scoped `POST /accounts/{account_id}/access/apps/{app_id}/revoke_tokens` containment. It must be demonstrated in the S4/S5 smoke test; per-user `revoke_user` is not preferred, because it reaches all applications.
- **S4/S5 exact original credential rejection (#12, #13):** retained as mandatory. One smoke test qualifies only the tested path; it is not a universal propagation guarantee.
- **S6 evidence (#14):** retained in reduced form, with public-disclosure review.

**Ambiguous-issuance exception.** An issuance outcome is ambiguous when a registration, token or refresh response is lost, times out, is malformed or is otherwise uncertain.
- Accepted residual risk: after assessment finds no evidence of compromise, the resulting grant may stay valid until it lapses.
- The configured grant duration inherits the 24-hour application session (recorded in “Operator-supplied deployed Worker and Access configuration evidence — 2026-12-01” and “Phase 79 effective OAuth callback permissions”). Absolute versus sliding semantics, in-flight issuance timing and provider enforcement are unverified. This is not a verified 24-hour bound, and not proof that nobody holds the credentials.
- On ambiguity: stop all issuance, record the event without credentials, and assess. No blind retries, and no lengthening of the grant, application or policy session durations.
- Containment for an ambiguous outcome without evidence of compromise is a separate operator decision.

**Suspected compromise is never accepted risk. Pre-authorized containment, in this order:**
1. Application-scoped `revoke_tokens`.
2. Confirm that `PMCP_FREE_TIER_VERIFIED` is `false`. If production is ever activated, restore it to `false`, and/or set both principal variables to empty, through a Git commit with existing CI and Workers Builds. Empty principal lists deny every identity (`tests/identity-permissions.test.mjs`).
3. If revocation fails or can't be verified, step 2 is the independent fail-closed fallback. It doesn't depend on Cloudflare revocation semantics: `CloudflareIngress` rejects every request with 503 before application or database initialization.

Verify the fallback through CI, the deployed version identity and the response-provenance check below. Do not assume the automatic build succeeded. Restoring service requires separate explicit operator approval after assessment; reactivation still requires production activation approval.

**Reinstatement.** S1–S3 are reinstated before any additional principal, shared access or independently administered client is added. Reassess on expanded permissions, Cloudflare or Access session or provider changes, and any credential compromise.

**Smoke-test parameters.** Separate explicit live-test authorization is still required.
- **Issuance budget:**
  - One public DCR registration, already accepted as possibly persistent (Phase 85), registering `refresh_token` explicitly.
  - One authorization-code exchange.
  - One refresh attempt.
  - Zero retries. Token-request client timeout: 30 s; a timeout is ambiguous.
- **Before testing:** abort if `expires_in` is under 600 s, or if the client clock offset exceeds 2 s.
- **Sequence (T0 = token response received, R = revocation request):**
  1. One baseline request with access token A by T0+60 s.
  2. `revoke_tokens` by T0+120 s.
  3. Probes with A at R+5, R+15, R+30, R+60, R+90 and R+120 s.
  4. One refresh attempt with the unused original refresh token at R+180 s, with the same `client_id`, endpoint and auth method.
- **Pass criteria:** first rejection by R+60 s; at least three consecutive rejections, ending with the R+120 s probe; every probe finished before T0+`expires_in`−300 s; refresh returns `invalid_grant`.
- **Stop and fail:** a baseline not admitted, any success after a rejection, a `revoke_tokens` failure, a refresh success or ambiguous refresh, or any unexpected response.
- **Cleanup on every outcome:**
  - A final application-scoped `revoke_tokens`.
  - Destroy the local credential material and the HMAC key.
  - Record the cleanup outcome and update the private client inventory.
  - The operator re-authenticates their own clients.

**Evidence limitation (post-revocation telemetry).** While `PMCP_FREE_TIER_VERIFIED=false`, `CloudflareIngress` returns 503 before `SecurityLog` exists, and Candidate D sets `invocation_logs=false`. Admitted requests therefore leave no persisted Worker telemetry, so positive Worker-log bracketing is unavailable in the current configuration. Enforcement-boundary evidence uses response provenance instead:
- **Admission:** the Worker's fixed 503 `Request unavailable.` with `Cache-Control: no-store` shows that Access admitted the request without activating production.
- **Rejection:** Access's 401 with `WWW-Authenticate` `error="invalid_token"` and `resource_metadata=…/.well-known/cloudflare-access-protected-resource/` shows rejection at the Access boundary.
- **Post-revocation positive control (optional, operator-classified):** an operator browser Access session request returning the Worker 503. This is a browser Access session, not a Managed OAuth grant.

Stronger server-side bracketing would need a temporary return to Candidate C invocation logs or an ingress log event. Each is a separately authorized change.

**S6 reduced evidence record** (raw credentials, headers, identity, IP or location, raw configuration and raw logs are never put in Git):
- Authorization reference.
- Client ID, auth method and granted `grant_types`.
- Truncated per-run HMAC-SHA256 fingerprints.
- UTC timings with clock offset.
- Baseline, probe and refresh status codes with response provenance.
- `revoke_tokens` status.
- Before/after digests of `oauth_configuration` and the Access policy.
- Cleanup outcome.
- Disclosure review.
- Status shown as suspended/replaced (S1–S3) versus passed (S4–S5).

**Preserved.** Phase 74, Phase 75, the Phase 85 no-provider-contact rule, the registration-persistence and authorization-code confidentiality acceptances, Candidate D, the Cloudflare and Turso Free-tier architecture, both activation gates and `PMCP_FREE_TIER_VERIFIED=false` all remain binding. No provider contact, genuine registration or issuance, live test, revocation, configuration mutation, new infrastructure or production activation is authorized by this amendment.

### Phase 89 Cloud Browser execution qualification — 2026-12-04

**Disposition: NO-GO for live Phase 86 execution.** A read-only ChatGPT Work Cloud Browser session was opened on the public capability documentation. The actual browser controls exposed user takeover, origin-bound secure form filling via opaque credential handles, and read-only page evaluation. The sign-in feature concerns website credentials. PMCP Managed OAuth authorization was not initiated or tested in this browser. OpenAI documents persistent browser data and sessions, user-input pauses, and cookie clearing. These features do not establish an isolated callback receiver, suppression of callback URLs in browser history or automation observations, transient token custody, or guaranteed destruction after interruption. The current PMCP callback allowlist provides no approved independent receiver. Sources: [Cloud Browser documentation](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt), [issue #5](https://github.com/gunesis-game/pmcp/issues/5).

A follow-up synthetic connectivity test bound a one-shot HTTP listener to the Work execution environment's IPv4 loopback address. A direct Cloud Browser navigation to that exact address and port returned `ERR_CONNECTION_REFUSED` while the listener was running. This rules out assuming shared loopback between the two exposed environments. No OAuth URL, code, token or real callback was used. An operator-controlled host with a browser and listener on the same machine remains a candidate under RFC 8252, subject to operator availability, exact redirect approval, callback confidentiality and an independently qualified revocation controller. Cloudflare documents explicit redirect entries and broader loopback allowances separately. No callback change is proposed for the tested Cloud Browser and Work executor combination. Sources: [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3), [Managed OAuth settings](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/#managed-oauth-settings).

Cloud Browser is a candidate for interactive authorization only as one component of an independently qualified route. The browser controls expose no autonomous callback listener or privileged scheduling interface. Background task continuation does not establish the Phase 86 clock, deadlines, or final cleanup on cancellation. The existing Cloudflare administrative connection can inspect the application-scoped revoke endpoint and keeps its administrative authentication separate from the browser. Endpoint availability and read access do not prove write permission or provide a deadline-bound invocation from an independent replay executor. Cloudflare documents that the operation revokes all tokens for the application. [Cloudflare API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/revoke_tokens/).

Before considering live execution, establish callback ownership and confidentiality, a credential-isolated replay executor with automatic timing, and an independently authorized administrative controller capable of receiving a credential-free trigger and performing containment and cleanup on interruption. Demonstrate that only sanitized evidence crosses these boundaries. Existing Phase 86 synthetic rehearsal remains valid in scope. Browser takeover or manual connector coordination does not close these prerequisites. S3 application containment and S4–S6 live evidence remain pending. No live OAuth operation, callback change, provider mutation or production activation was performed.

Read-only baseline at `97fa0e9fa4860847c18d88528465580d0530bba4`: package 0.1.1, [CI 47373496152](https://github.com/gunesis-game/pmcp/actions/runs/47373496152) successful with 400/400 and no known vulnerabilities. Successful Cloudflare build `667ef5f0-6a64-4e04-ace1-988dc450467d` matched the commit and upload of version #137, `52893495-b54b-4b20-8862-5c5f9c64e227`. Active version `3fa83b16-5a2b-479f-a410-76c1b3b5a295` remained at 100%; both versions reported `PMCP_FREE_TIER_VERIFIED=false`, and script workers.dev and previews were disabled. This is a baseline snapshot, not immediate live-test preflight or promotion authorization.

The Windows browser and PowerShell callback check runs in PMCP CI alongside the existing Ubuntu synthetic acceptance. The first [Windows job](https://github.com/gunesis-game/pmcp/actions/runs/47388880092/job/145236543055) verified wrong-state rejection, a clean redirect in headless Chrome, and a completion signal that contained neither the dummy code nor state. It used only loopback and no Cloudflare credentials. [Issue #5](https://github.com/gunesis-game/pmcp/issues/5) holds the execution plan and evidence. Phase 86 live revocation acceptance remains pending.

### CI evidence retention decision — 2026-12-04

An external assessment found that every CI run cited as acceptance evidence in `docs/status.md` and issue #8 (including 46524727236, 47163371128, 47163739259, 47169905923 and 47223163583) returned HTTP 404: the binding four-run retention policy had deleted them. Only five runs existed repository-wide at the time. Commit SHAs and prose summaries in records and issues remain; raw logs are unrecoverable.

Operator decision: keep the four-run retention policy unchanged and record durable CI evidence in the repository. Committing evidence files to `main` was rejected because `scripts/worker-upload-guard.mjs` requires the build commit to remain current `main` with its own successful CI run, and because Workers Builds exclusion of documentation paths (#15) is not yet confirmed. Instead, PMCP CI appends a plain-text evidence note to the exact tested commit under `refs/notes/ci-evidence` after all other steps succeed on `main`. The notes ref is not a branch: it never moves `main`, triggers no workflow or Workers Build, and is never force-pushed. A failure to record the note fails the run. The note format and usage are in [deployment — CI evidence](../deployment.md#ci-evidence). Status links to deleted runs were annotated; past records are unchanged (append-only). No change to activation gates, `PMCP_FREE_TIER_VERIFIED`, providers, dependencies or credentials beyond using `PMCP_REPO_WRITE_TOKEN` in the evidence step.

### Phase 86 scheduler dispatch tolerance — 2026-12-04

Operator explicitly approved a maximum 250 millisecond scheduler dispatch tolerance, without extending any hard acceptance deadline. Dispatch must not precede its target or exceed target plus 0.250 seconds; record actual monotonic dispatch times. All existing offsets, completion deadlines, expiry margins, credential continuity, cleanup and separate live authorization remain binding. Synthetic-only CI; no live operations authorized.

### Operator-approved Windows hosted live acceptance amendment — 2026-12-04

The operator accepted the proposed narrow amendment: permit manually triggered, operator-authorized Phase 86 live acceptance through the existing GitHub-hosted Windows runner. Preserve all credential confidentiality, timing, revocation, cleanup, Free-tier and production activation requirements. Ordinary CI remains synthetic-only. This supersedes the synthetic-only restriction solely for the separately gated live workflow. Development and qualification are authorized; actual live execution, callback changes and credential provisioning require separate explicit authorization. Secure interactive authentication and whole-runner interruption recovery remain unqualified; no live execution is permitted until these prerequisites are established. Track implementation and acceptance in issue #5.

### AI agent commit identity decision — 2026-12-05

Operator direction (verbatim): "add to repo steering about Claude needing to make GitHub repo changes as itself and not use my own details".

Context: during the 2026-12-05 documentation consolidation, Claude first prepared a commit using the operator's name and email, and the session's safety check refused the push. The change was then committed as `Claude <noreply@anthropic.com>` (`4c89344`) and pushed with the operator's approval. Decision: AI agents make all repository changes under their own identity, never the operator's details; the binding rule is in [directives — AI agent commit identity](../directives.md#ai-agent-commit-identity). No change to activation gates, providers, credentials or existing automation identities.

### Claude GitHub tooling decision — 2026-12-05

Operator direction (verbatim): "gh CLI is mandatory for Claude because only Claude strugglers for some reason".

Context: on 2026-12-05 Claude's GitHub MCP calls failed intermittently (for example a header-mismatch error on an issue read), while the gh CLI worked through the session's REST access. Decision: Claude uses the gh CLI for all GitHub work (issues, comments, commits verification and CI status), through the REST API where GraphQL is unavailable. Other AI agents keep GitHub MCP as the mandatory tool. The binding rule is in [directives — engineering rules](../directives.md#engineering-rules). No change to commit identity, direct-to-`main` workflow, activation gates or credentials.

### Read-only Cloudflare API observation — 2026-12-05

Operator direction (verbatim): "Use the CloudFlare mcp", then "Try the new MCP I just added". Claude used the operator-connected Cloudflare API MCP server for GET requests only; nothing was created, changed or revoked, and no OAuth flow was started. Account identifiers are omitted.

- **Worker `pmcp`:** active deployment since 2026-12-03 18:06 UTC is version `3fa83b16-5a2b-479f-a410-76c1b3b5a295` at 100%. The newest upload is version 144, `d40d0ce3-6916-4971-a307-93c21ee5ea0d` (2026-12-04 21:36 UTC), inactive. workers.dev and previews are disabled. Both versions bind `PMCP_FREE_TIER_VERIFIED=false`, `PMCP_ALLOWED_ORIGINS` empty, and secrets only as `secret_text` bindings.
- **Access:** exactly one application, PMCP (type `mcp`), one Allow policy with an Emails include and no Require or Exclude rules, session 24 hours. Managed OAuth and dynamic client registration are enabled with exactly two allowed redirect URIs (the account dashboard MCP callback and `https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback`); `allow_any_on_localhost` and `allow_any_on_loopback` are false.
- **Login method:** the only identity provider is type `cloudflare` (sign in with a Cloudflare account), with `restrict_to_account_members` true; the application's `allowed_idps` is empty, so that provider applies. This answers the login-method question in #21: unattended fresh sign-in means automating a Cloudflare account login.
- **Previously unobserved setting:** the Access application's CORS settings allow all origins, headers and methods. This is an observation for production acceptance (#7), not an assessment.

### AI agent GitHub account decision — 2026-12-05

Context: another AI agent reported that its GitHub connector is authenticated as the operator's account `gunesis-game-owner`, and stopped because the [AI agent commit identity decision](#ai-agent-commit-identity-decision--2026-12-05) prohibited GitHub writes under the operator's identity. Claude then checked its own session: the gh CLI is also authenticated as `gunesis-game-owner`. Claude's commits that day were authored `Claude <noreply@anthropic.com>`, but its pushes, the creation of issues #20 and #21, the edits to #5, #7, #8 and #21, and its comments on #5, #7, #15, #18 and #19 were recorded by GitHub under the operator's account.

Operator direction (verbatim): "Update the documentation continue as you were with using gunesis-game-owner, the documentation should reflect this for other agents as well".

Decision: AI agents may perform GitHub operations (pushes, issues, comments, edits, CI checks) through the connected `gunesis-game-owner` account that their GitHub integration provides. Git commits remain authored and committed under the agent's own identity, never the operator's name or email. This amends the earlier commit identity decision for GitHub operations only; the binding rule is in [directives — AI agent commit identity](../directives.md#ai-agent-commit-identity). The listed actions of 2026-12-05 are covered by this decision.

### Operator decision: retire suspended mock OAuth browser suite — 2026-12-05

Operator direction (verbatim): "Retire the suspended mock OAuth browser suite under issue #18. Record the decision, preserve historical evidence, remove the obsolete suite and qualify CI."

Decision: retire the suspended Phase 85 mock OAuth browser suite from main. This supersedes the earlier preservation wording only for keeping its executable files in the current tree. Historical decisions and evidence remain intact in [Phase 85 records](phase-85-synthetic-oauth-client.md) and Git history. Last accepted complete suite: [commit `5a6624bb5ed4ea201eee4773a3d45190cd0ea8e1`](https://github.com/gunesis-game/pmcp/tree/5a6624bb5ed4ea201eee4773a3d45190cd0ea8e1), [CI run 47501856291](https://github.com/gunesis-game/pmcp/actions/runs/47501856291), 389/389 tests, high-severity audit clean, durable CI evidence on `refs/notes/ci-evidence` for that exact commit. Run retention remains unchanged; the durable note and commit are the evidence anchors. Removed eight mock test files, six mock fixtures and `scripts/browser-native-acceptance.mjs`, and its Linux CI step. The independent Phase 86 fixtures, Windows synthetic acceptance and product security tests remain. Expected test count after retirement: 341 (48 fewer); actual qualification requires CI. No application version increment, provider operation, live OAuth authorization or activation change is authorized by this decision. [Issue #18](https://github.com/gunesis-game/pmcp/issues/18).

### Mock suite retirement qualification — 2026-12-05

[Commit `674744be3e4ca20e945ae29fc0a5f20c695f2b1d`](https://github.com/gunesis-game/pmcp/commit/674744be3e4ca20e945ae29fc0a5f20c695f2b1d), [CI run 47502382330](https://github.com/gunesis-game/pmcp/actions/runs/47502382330): all three jobs passed; 317/317 tests, no failures, skips, cancellations or todos; both architecture checks passed; high-severity dependency audit reported no known vulnerabilities; application version 0.1.1 unchanged; durable CI evidence note recorded. Compared all 389 passing test result names from the preceding accepted run with the 317 passing names in this run: exactly 72 removed, zero added. The removed names belong to the authorized mock suite, including nested cases. The initial estimate of 48 was not the actual runner count. Independent Windows and Phase 86 acceptance retained. No provider operation, live authorization or activation change. Issue #18 acceptance satisfied.

### Phase 86 manual dry workflow qualification — 2026-12-05

[Commit `be91493b6417fd46f327c68c94aad1975db94428`](https://github.com/gunesis-game/pmcp/commit/be91493b6417fd46f327c68c94aad1975db94428) passed ordinary CI [47503827153](https://github.com/gunesis-game/pmcp/actions/runs/47503827153), 326/326 tests, clean high-severity audit and durable CI note. Operator manually dispatched [47504042090](https://github.com/gunesis-game/pmcp/actions/runs/47504042090), all four jobs successful, including Windows Node checksum verification, synthetic execution, exact ordinary CI note validation and sanitized dry note append to refs/notes/ci-evidence. No provider secrets used; the existing repository automation credential was used only for the evidence note push. No genuine provider contact or live acceptance. S4–S6 remain pending; D1–D5 approvals and live boundaries outstanding. The Windows release manifest checksum was verified, not independently pinned. Issue #20 remains open.

### Phase 86 preflight qualification — 2026-12-05

[Commit `395c431ae52b28e8b314b12b0b73b0979ca63fbd`](https://github.com/gunesis-game/pmcp/commit/395c431ae52b28e8b314b12b0b73b0979ca63fbd), [CI 47504407310](https://github.com/gunesis-game/pmcp/actions/runs/47504407310): 329/329 tests, clean high-severity audit, durable note recorded. Pure injected-state comparison and pre-exchange recheck qualified in repository scope only. Provider reader and actual authorization remain unqualified. Issue #20 and #21 disagree about D3 credential exposure; preserve recovery-only isolation pending explicit reconciliation. No provider contact, provisioning or activation.

### Phase 86 D2 Option B — 2026-12-05

Operator direction (verbatim): "Option B". Context: the two options offered were A — retain unattended execution with temporary Cloudflare account credentials in a protected GitHub environment; B — amend the execution specification to permit a safer authentication approach that avoids placing account-wide credentials on the hosted runner. Decision: reject A; do not provision or transfer account-wide sign-in credentials or second factors to the hosted runner. Record the existing unattended fresh sign-in path as blocked. The specific replacement authentication method, including whether attended sign-in or a different identity method is permitted, has not been selected or authorized. This decision allows bounded evaluation of safer approaches, not their deployment or execution. Preserve the existing provider, infrastructure, single principal, fresh genuine authorization, exact original credential rejection, timing and independent recovery requirements until specifically amended. No callback changes, live operations, credential provisioning, new identity provider, remote desktop, or production activation authorized. D1, D3–D6 and selection/qualification of the replacement D2 method remain pending. See [#21](https://github.com/gunesis-game/pmcp/issues/21) and [#5](https://github.com/gunesis-game/pmcp/issues/5).

### Operator decision: GitHub-only automated acceptance — 2026-12-05

Operator direction (verbatim): "No this must strictly stay git workflow automated repeatable manual trigger for now and future I will not be running these tests on my devices". Binding interpretation: acceptance execution must remain automated, repeatable, manually dispatched GitHub workflows; no operator-device test execution or attended authentication on operator devices. Ordinary synthetic push CI remains unchanged. Preserve D2 Option B (no account-wide credentials or second factors on hosted runners), unattended execution, existing acceptance criteria, separate provisioning and live approvals, both activation gates and false flag. The local-device authentication proposal is withdrawn. No replacement authentication method or provider changes approved. D2 remains blocked pending a supported unattended method.

### Phase 86 D2 email PIN identity migration — 2026-12-05

Operator answer to dedicated free Gmail mailbox proposal: "Yes". Operator confirmed account and app password created, environment screenshots showed main-only branch and two environment secrets, owner reviewer selected, self-review allowed and administrator bypass unchecked; repository-level duplicates removed (verbatim: "I delete both of the first ones I added before creating the environment"). This is operator-supplied setup evidence, not independent runtime verification. Operator answer to explicit proposal to replace existing Cloudflare account sign-in with native email PIN for the dedicated Gmail identity while preserving exactly one authorized principal: "proceed". Approves the narrow identity-policy migration, not adding a second principal, changing callbacks, genuine acceptance execution or activation. Dedicated mailbox app password is broad mailbox access, not a Cloudflare administrative credential; never expose its value. No new application infrastructure or paid resources. Retain independent recovery and all Phase 86 criteria. D2 qualification and D1, D3, D5, D6 remain pending; D4 setup operator-confirmed, runtime verification pending. Stage ordering remains binding.

### Phase 86 D3 app-scoped recovery credential — 2026-12-05

Operator answer to allowing a short-lived PMCP-app-only Admin token that can also edit or delete that app until expiry: “Approve PMCP-app-only Admin”. Cloudflare's permission catalog lists Access: Apps Revoke at account scope and Individual Access App Admin at individual Access app scope. This amendment permits the latter permission restricted to the existing PMCP Access app. The recovery job's code remains limited to the app's documented [revoke application tokens endpoint](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/revoke_tokens/).

Keep the credential in the protected GitHub environment and expose it only to the independent recovery runner. Use a short expiry covering the explicitly authorized run and retire it at Phase 86 close. Keep the endpoint and invocation budget fixed. This scope decision leaves callback changes, credential provisioning, live dispatch, promotion, and production activation under their separate approvals. Recovery qualification remains tracked in [#21](https://github.com/gunesis-game/pmcp/issues/21).

### Phase 86 D1 callback retention and first signin approval — 2026-12-05

The operator first answered “Leave callbacks unchanged”, then approved the exact loopback callback with “I approve the temporary but we need to stop with temporary the entire phase 86 needs to be able to run inn all modes on demand if we leave everythinng temporary then that is not going to be possible”. When asked whether to retain this exact URL after Phase 86 closes, the operator answered “Keep the exact callback allowlisted”. Add and retain only `http://127.0.0.1:53635/pmcp-oauth/callback` alongside the two existing Cloudflare HTTPS callbacks. Keep wildcard localhost and loopback disabled. This supersedes the prior Stage 5 plan to remove this callback.

Retain the manually dispatched GitHub workflow for repeatable use in all Phase 86 modes. A runnable workflow does not confer authorization to issue or revoke tokens. The operator answered “I approve” when advised that the first `signin` qualification run required its own approval. That first-run approval applies after provisioning and read-only preflight pass. Subsequent genuine runs and the `live` acceptance run retain separate approvals. The short-lived recovery credential and its exclusive runner scope remain governed by D3. Worker traffic changes and production activation remain separately authorized. See [#21](https://github.com/gunesis-game/pmcp/issues/21).

### Phase 86 two-principal decision and S1–S3 reinstatement — 2026-12-05

Operator direction (verbatim), on the previous principal replacement: "phase 86 git workflows and running different modes is not temporary it needs to be always there if we want to test end to end integration with Cloudflare. gunesis.game.pmcp@gmail.com mailbox was created for this purpose, it is not a production mailbox". Asked whether the Worker should authorize both the operator's own identity and the test mailbox rather than only the mailbox, the operator answered "Yes, both". Advised that the [single-principal rescoping](#phase-86-binding-operator-approved-single-principal-oauth-revocation-rescoping--2026-12-03) reinstates S1–S3 before any additional principal is added, and offered (A) a narrow amendment exempting the operator-owned test identity, (B) adding both principals and reinstating S1–S3, or (C) keeping the mailbox as sole principal until production activation, the operator answered "Option B".

**Principals.** `PMCP_READ_PRINCIPALS` and `PMCP_WRITE_PRINCIPALS` list exactly two identifiers with identical read and write grants: the operator's identity (`dbfe8583…039e`, restored) and the dedicated test mailbox identity (`5b372086…de56`). This supersedes "replace (not supplement)" in the [D2 email PIN decision](#phase-86-d2-email-pin-identity-migration--2026-12-05) and the single-principal conditions it relied on. The test mailbox is an operator-controlled automated-testing identity, not a production mailbox. Neither identifier has been verified against a live sign-in through the email PIN provider; a different subject for the operator's email under that provider would require a corrected identifier. Access policy changes allowing both emails remain separately authorized live configuration changes.

**S1–S3 reinstated.** The single-principal scope of Phase 86 no longer applies. S1 grant identification (#9), S2 unknown-grant recovery (#10) and S3 grant-specific revocation (#11) are mandatory again alongside S4/S5 and S6. The existing harness, preflight and Cloudflare observation require a single principal and a single Allow email; they therefore fail closed against the two-principal configuration. That is intended: no Phase 86 `signin` or `live` run may proceed until S1–S3 acceptance is specified and implemented and those checks are updated to the approved two-principal state.

**Permanence.** The Phase 86 workflow and all its modes, the exact loopback callback, the dedicated test mailbox and its protected environment secrets, and the app-scoped recovery credential are standing end-to-end test infrastructure, not temporary Phase 86 artefacts. The recovery credential keeps its D3 scope and short expiry but is rotated before each authorized run instead of being retired at Phase 86 close. Each genuine run, credential provisioning, Worker promotion and production activation still requires its own explicit approval; `PMCP_FREE_TIER_VERIFIED` stays `false`.

### Access policy membership decision — 2026-12-05

Operator direction (verbatim), on adding principals by commit: "no commits should happen at all, Cloudflare gives PMCP a user id or a token that means Cloudflare is telling the PMCP app that this user is allowed, for read and write we need to find it is is possible in Cloudflare to pass this to the PMCP app, thenn all the thiiis principle stuff goes away".

Research (public Cloudflare documentation only): the Access application assertion carries the user's `sub`, `email` and the admitting application's `aud`. Identity-provider groups reach the token only when an SSO provider is configured to send them as a custom claim; Cloudflare's email one-time PIN has no groups, and Access groups are not placed in the token ([application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)). A per-user read or write signal is therefore not available for email PIN users. Offered (1) one Access application whose admitted identities all read and write, or (2) separate read and write Access applications distinguished by `aud`, the operator answered "Option 1: one Access application, and everyone it lets in can read and write".

**Decision.** The Cloudflare Access application's Allow policy is the sole membership decision. Every identity it admits, presenting a valid application assertion for the configured issuer and audience, receives repository-wide `pmcp:read` and `pmcp:write`. `PMCP_READ_PRINCIPALS`, `PMCP_WRITE_PRINCIPALS` and `IdentityPermissions` are removed; adding or removing a person is a Cloudflare Access policy change and needs no commit, build or promotion. The SHA-256 issuer/subject principal identifier remains only PMCP's internal identity for quotas, concurrency and cursor binding. Read-only access is not available under this decision. This supersedes the [approved initial identity grants](cloudflare-setup-2026-11-30-to-12-01.md#approved-initial-identity-grants--2026-12-01) and the principal lists of the [two-principal decision](#phase-86-two-principal-decision-and-s1s3-reinstatement--2026-12-05); that decision's S1–S3 reinstatement and permanence remain in force.

**Accepted risk.** PMCP no longer has an allowlist independent of Access. A mistaken Allow rule (for example one that matches everyone) would grant full read and write. The Phase 86 Cloudflare observation accepts only one Allow policy made entirely of exact email includes, with no Require or Exclude rules, and reports fingerprints of every admitted email; the Phase 86 preflight still requires exactly one approved admitted mailbox and so fails closed while the policy admits more than one identity, consistent with S1–S3.

**Containment.** The earlier fallback of emptying both principal variables no longer exists. Pre-authorized containment becomes: application-scoped `revoke_tokens`, removing emails from the Access policy, and `PMCP_FREE_TIER_VERIFIED=false`, which makes `CloudflareIngress` reject every request before application initialization. Removing one person still requires app-wide token revocation, which signs out every user. Each Access policy change remains a separately authorized live operation.

### Gmail identity requirement — 2026-12-05

Operator direction (verbatim): "What we MUST have as far as PMPC is concern, is that there MUST always be an emailaddress and it MUST be a Gmail address. You also need to go through ALL the documentation and GitHub issues and make sure they are aligned."

**Requirement (binding).** Every PMCP identity is a Gmail address. The production Worker rejects any Cloudflare Access assertion without an `email` claim, or whose email (compared case-insensitively) is not a plain `@gmail.com` address: letters and digits with single dots, no `+` tags, no `googlemail.com`, no other domains. Rejection returns the standard invalid-token response; nothing else about the request is processed. The Access Allow policy may contain only Gmail email includes; the Phase 86 Cloudflare observation refuses any other policy. This applies to the production Worker; the local Node acceptance host keeps its synthetic test configuration.

**Not yet verified live.** Cloudflare documents an `email` claim in application tokens for identity logins, and the Managed OAuth origin receives the resolved application token. Whether that claim is present for this application and the email PIN login has not been observed live; if it is absent, every request is rejected (fail closed). Live confirmation belongs to the Phase 86 qualification runs.

### Workflow identity is an ordinary identity — 2026-12-05

Operator direction (verbatim): "now for the gunesis.game.pmcp@gmail identity, this just is just another identity, we just so happen to use it for testing only. But is does not get special treatment in Cloudflare or PMCP, it is used in the live git workflow end to end tests which is initiated and in progress for phase 86. all documents and git hub issues should be aligned with this".

**Decision.** The Gmail identity that the Phase 86 workflow signs in as (stored as `PMCP_GMAIL_ADDRESS` in the `phase86-live` environment) is an ordinary PMCP identity. Cloudflare admits it through the same Access Allow policy and email PIN login as any other Gmail identity, and PMCP grants it the same read and write; nothing in Cloudflare or PMCP treats it differently. Its only distinction is operational: it is the identity the end-to-end workflow uses. Earlier wording that called it a dedicated test mailbox, a separate test principal or a non-production identity is superseded by this entry.

**Phase 86 checks.** The live preflight no longer requires the Access policy to admit only the workflow identity. It requires the admitted Gmail list to match the separately approved list exactly, and the workflow identity to be one member of it. The single-identity flag is removed from the Cloudflare observation. S1–S3 stay reinstated; `signin` and `live` remain refused by the workflow until they are implemented.
