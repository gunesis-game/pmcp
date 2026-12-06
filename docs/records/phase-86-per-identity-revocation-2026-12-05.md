# Phase 86 per-identity revocation acceptance (2026-12-05 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Continues the OAuth revocation history in [phase-86-89-oauth-revocation.md](phase-86-89-oauth-revocation.md), which reached the size limit.

## Per-identity S1–S3 decision — 2026-12-05

**Context.** The [two-principal decision](phase-86-89-oauth-revocation.md#phase-86-two-principal-decision-and-s1s3-reinstatement--2026-12-05) reinstated S1–S3. The research in #9–#11 found no grant identifier, grant listing, grant-specific revocation or single unknown-grant recovery in Cloudflare Access Managed OAuth, so the original [Phase 76](risk-decisions-phases-68-77.md#phase-76-binding-operator-decision-retain-live-oauth-revocation-requirements--2026-12-02) wording cannot pass on the fixed providers. Offered (1) recording a blocker, (2) researching and specifying a per-identity version for approval, or (3) returning to one admitted identity, the operator answered "research and specify a per-identity version for your approval".

**Research (public Cloudflare documentation only, read 2026-12-05).**
- `POST /accounts/{account_id}/access/organizations/revoke_user` with body `email` revokes a user's Access tokens across all applications ([API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/organizations/methods/revoke_users/)). Accepted permissions include "Access: Organizations Write".
- After a per-user revoke the user cannot log in again for up to 1 minute; an identity that is still admitted can start a new session ([session management](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)).
- `GET /accounts/{account_id}/access/users?email=…` and `GET /accounts/{account_id}/access/users/{user_id}/active_sessions` list a user and their sessions (`nonce`, `iat`, `expires`, `ttl`, covered apps). Accepted permissions include "Access: Users Read". No per-session revoke is documented ([users](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/users/methods/list/), [sessions](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/users/subresources/active_sessions/methods/list/)).
- No way to revoke one user from one application is documented.
- The [Managed OAuth page](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/) describes opaque access tokens and a refresh token bounded by the grant session, with policies re-evaluated on refresh. It does not say which revocation mechanism invalidates Managed OAuth tokens; only the live run can show it.

**Proposal.** Posted for approval in [#5](https://github.com/gunesis-game/pmcp/issues/5#issuecomment-7439451192); that comment holds the full text. Its four open decisions were: (1) approve the per-identity definitions with their limitations; (2) widen the D3 recovery credential to the permissions `revoke_user` and the user and session reads need, still exposed only to the recovery runner and rotated per run, so that the live runner never holds it; (3) the non-interference control, (a) read-only comparison of the operator identity's session list before and after, or (b) a second workflow identity; (4) keep the workflow identity admitted by the PMCP application only. The recommendation was yes to 1, 2 and 4 and (a) for 3.

**Operator answer (verbatim):** "Approve with (a)"

**Decision (binding).** In place of the original Phase 76 S1–S3 wording, while PMCP's admitted identities are Gmail identities under one Access application:

- **S1, per-identity identification.** Every PMCP credential is attributed to exactly one admitted Gmail identity. The live run's credentials belong to the workflow identity only. Read-only, before and after issuance, the workflow identity's active sessions are listed: after issuance a session covering the PMCP application appears for it, and the run creates none for the operator identity. Preflight confirms the workflow identity is admitted by the PMCP application's Allow policy and by no other Access application. Accepted limitation: several clients of one identity cannot be told apart; a grant is attributable to an identity, not to a client.
- **S2, per-identity recovery from an unknown grant.** On any ambiguous issuance for the workflow identity, all issuance stops and `revoke_user` is called once for that identity, which needs no knowledge of the unknown token. The read-only session list must then show no PMCP session for that identity after the documented 1-minute bound plus a fixed margin. No retries. A failed or unclear result triggers the existing containment: app-wide `revoke_tokens`, then the activation-gate fallback. S2 is not met until the live run shows that `revoke_user` rejects Managed OAuth credentials.
- **S3, per-identity revocation.** The revocation under test is `revoke_user` for the workflow identity. App-wide `revoke_tokens` remains the pre-authorized containment if `revoke_user` fails or cannot be verified. S4 and S5 then run unchanged against the workflow identity's exact original access token and unused refresh token, with the existing issuance budget, timing, 250 ms dispatch tolerance and attribution rules.
- **Non-interference control: option (a).** The operator identity's session list is read before and after the revoke and must be unchanged by it. This shows its sessions survive, not that its tokens still work; that limitation is accepted. No additional identity, mailbox or sign-in.
- **S6** additionally records session-list fingerprints and the `revoke_user` acknowledgement, without email addresses or raw credentials. S4–S6 are otherwise unchanged.

**D3 amended.** The recovery credential keeps Individual Access App Admin restricted to the PMCP Access application and adds the account-scope permissions "Access: Organizations Write" (for `revoke_user`) and "Access: Users Read" (for the user and session lists). It stays in the `phase86-live` environment, exposed only to the independent recovery runner, short-lived and rotated before each authorized run. The live Windows runner never holds it: the controller requests revocation from the recovery runner. This resolves the mismatch between #20 (live controller revokes with D3) and the [D3 record](phase-86-89-oauth-revocation.md#phase-86-d3-app-scoped-recovery-credential--2026-12-05) (recovery runner only) in favour of the D3 record. The recovery code stays limited to the documented endpoints named above and a fixed invocation budget.

**Workflow identity scope.** The workflow identity is admitted by the PMCP application only, because `revoke_user` reaches every application that identity can use.

**Not authorized by this decision.** Credential provisioning or rotation, Access policy changes, callback changes, any `signin` or `live` run, Worker promotion and production activation keep their own approvals. `signin` and `live` stay refused until this decision is implemented and the workflow is updated. `PMCP_FREE_TIER_VERIFIED` stays `false`. Implementation is tracked in [#5](https://github.com/gunesis-game/pmcp/issues/5) and [#20](https://github.com/gunesis-game/pmcp/issues/20).

## Controller revocation request channel — 2026-12-05

**Question.** Under the [per-identity decision](#per-identity-s1s3-decision--2026-12-05) the live Windows runner never holds the D3 credential, so the controller must ask the independent recovery runner to call `revoke_user` mid-run, and the acknowledgement must reach the controller before the first probe at r + 5 s (250 ms dispatch tolerance). Offered (a) a GitHub-only channel: the controller posts a commit status as the request, adding `statuses: write` to the live job only, and reads the confirmation from the recovery job's step through the Actions jobs API, with the stated risk that polling delay may miss the 5-second window and fail the run on timing; (b) a separate revoke-only credential on the live runner; or (c) measuring probe times from the acknowledgement instead of the request, the operator answered "Option (a)".

**Decision (binding).**
- The live job alone gains `statuses: write`. The controller posts commit statuses on the run's exact commit with fixed contexts and this run's URL as the target; they carry no credential, address or token-derived value.
- The recovery job reads commit statuses (`statuses: read`) and accepts only a status with the exact context, this run's target URL and the GitHub Actions bot as creator.
- Confirmation returns through the recovery job's dedicated step outcome, read by the controller through the Actions jobs API it already uses.
- The Phase 86 timing contract is unchanged: r is the revocation request time, and an acknowledgement after r + 5 s fails the run on timing. That failure is a demonstrated timing blocker, not a reason to retry or relax the tolerance.
- No new credential, secret or infrastructure. `signin` and `live` remain refused until the remaining S1–S3 work is implemented.

## Phase 86 preflight read credential — 2026-12-05

**Question.** The live preflight reader ([phase86-cloudflare-observation.mjs](../../scripts/phase86-cloudflare-observation.mjs)) needs a read-only Cloudflare token that was never decided. The [per-identity S1](#per-identity-s1s3-decision--2026-12-05) check that no Access application but PMCP admits the workflow identity also needs to list every Access application and its policies, which is account-wide. Offered: a separate read-only preflight token with Workers Scripts Read and account-wide Access: Apps and Policies Read, held in `phase86-live` and given only to the preflight job.

**Operator answer (verbatim):** "I approve with separate read-only preflight token with Workers Scripts Read and account-wide Access"

**Decision (binding).**
- A separate read-only preflight token, distinct from the D3 recovery credential, with Workers Scripts Read and account-wide Access: Apps and Policies Read. It is a `phase86-live` environment secret given only to the preflight job, never to the live Windows runner or the recovery runner.
- The reader stays limited to GET requests on the fixed account: the PMCP Worker's deployments, versions and subdomain settings, the PMCP Access application, and the Access application list.
- The S1 check fails closed. Any other application with a non-deny policy whose include rules are not all explicit emails of other mailboxes (or service tokens) counts as admitting the workflow identity. Gmail spellings of one mailbox (case, dots, `+` suffix, googlemail.com) compare equal. Exclude and require rules are ignored, which can only overstate admission.

**Gap found while implementing.** The reader also reads the email PIN identity provider (`GET /access/identity_providers/{id}`) to confirm it is the one-time PIN login. Cloudflare's API reference lists only Identity Providers or Organizations, Identity Providers and Groups permissions (or Zero Trust Read/Write) for that endpoint; Access: Apps and Policies Read does not cover it. That permission was described in the question but not named in it, so it is not approved. The preflight cannot pass until the operator decides it.

**Not authorized by this decision.** Creating or storing the token, any Cloudflare request, and any `signin` or `live` run keep their own approvals. `PMCP_FREE_TIER_VERIFIED` stays `false`.

## Preflight token identity-provider read — 2026-12-05

**Question.** The [preflight read credential](#phase-86-preflight-read-credential--2026-12-05) did not cover the reader's check that PMCP's identity provider is the one-time PIN login (`GET /access/identity_providers/{id}`). The narrowest permission Cloudflare's API reference lists for that endpoint is "Access: Identity Providers Read". Asked whether to add it to the same preflight token, the operator answered "Yes, add it".

**Decision (binding).** The preflight token's permissions are Workers Scripts Read, account-wide Access: Apps and Policies Read and Access: Identity Providers Read, all read-only. The reader reads only the fixed email PIN identity provider with it. Everything else in the preflight credential decision is unchanged, including that creating or storing the token and any `signin` or `live` run keep their own approvals.

## Preflight token on the live runner — 2026-12-05

**Question.** The live composition runs the preflight on the Windows live runner twice, before sign-in and again before the code exchange, because sign-in can take minutes. The [preflight read credential](#phase-86-preflight-read-credential--2026-12-05) was approved for the preflight job only, which finishes before the live job starts. Offered: (1) also give the live runner the same read-only preflight token, never the recovery credential (recommended); or (2) drop the re-check before the exchange, which weakens an existing safeguard. The operator answered "Yes, approve it" to (1).

**Decision (binding).** The read-only preflight token (Workers Scripts Read, account-wide Access: Apps and Policies Read, Access: Identity Providers Read) is given to the preflight job and to the live Windows controller job, and to no other job. The live runner still never holds the D3 recovery credential. Both preflight reads stay mandatory. Everything else in the preflight credential decision is unchanged.

## Per-run approved preflight snapshot — 2026-12-05

**Question.** The live preflight compares observed state with approved values, two of which had no source: the approved Worker version and the admitted identities' fingerprints. Storing them as `phase86-live` environment variables before each run was proposed. The operator asked why a workflow job could not set them, pointing to `PMCP_REPO_WRITE_TOKEN`. Answered: that token is documented as Contents: Read and write only; writing environment variables needs Environments: write, which also covers environment secrets and would let automatic push-triggered jobs overwrite the `phase86-live` secrets; and saving Cloudflare's current state as "approved" would make the preflight compare Cloudflare with itself. Offered instead: a per-run snapshot read by the preflight job, shown in the run summary and approved through the `phase86-live` environment review of the live and recovery jobs, with no Cloudflare dashboard visit. The operator first said "I am not going to go browser to CloudFlare portal to get al this every time we need to do a phase 86 run", was told the snapshot needs no dashboard visit, and answered "yes I approve but I need a user manual now of procedures that needs to happen".

**Decision (binding).**
- The preflight job reads the active Worker version and the PMCP application's admitted identity fingerprints with the read-only preflight token, together with the other preflight observations, and writes them to the run summary without email addresses, flagging anything unexpected.
- The operator's `phase86-live` environment review of the live and recovery jobs, given after reading that summary, is the approval of that snapshot. The snapshot passes to the live job as its approved values.
- The live runner's preflight requires Cloudflare to match the snapshot before sign-in and again before the code exchange. Any change stops the run.
- No environment variables, no new credential and no change to `PMCP_REPO_WRITE_TOKEN`.
- An operator manual of Phase 86 procedures is added: [phase-86-operator-manual.md](../phase-86-operator-manual.md).

## S6 disclosure review by fixed field list — 2026-12-05

**Question.** The [S6 reduced evidence record](phase-86-89-oauth-revocation.md#phase-86-binding-operator-approved-single-principal-oauth-revocation-rescoping--2026-12-03) requires a public-disclosure review. The repository is public: a run's logs, step summary and evidence note are public when written, so there is no private place to hold a live run's evidence for review before it is published. The S6 projection (`scripts/phase86-live-evidence.mjs`) builds every field from a fixed allowlist: fixed status values, fixed-length hexadecimal fingerprints and digests, ISO UTC times, bounded numbers and a client ID matching `[A-Za-z0-9_-]{1,128}`; anything else becomes a fixed placeholder. Identity fingerprints are reduced to counts. The agent asked whether the operator approves the fixed field list, including the client ID, as the S6 disclosure review, with each run's record published automatically. The operator answered: "I approve of the fixed field list, including the client ID, as the S6 disclosure review, with each run's record published automatically".

**Decision (binding).**
- The S6 disclosure review is the review of the fixed field list, not a review of each run's content before publication. A change to the field list or to how a field is reduced needs a new disclosure review.
- The **Record live evidence** job publishes each `live` run's reduced record to the run summary and the commit's `ci-evidence` note automatically, pass or fail.
- The registered client ID, its auth method and its grant types are published.
- The agent reads each published record after the run. Content outside the approved fields is treated as a disclosure incident and reported to the operator.
- Each record still shows `live-acceptance: pending review`. Acceptance is a separate operator decision after the agent's evidence review, and the authorization reference (the run's approval on #5) is added then.
- Unchanged: no raw credentials, headers, identity, IP or location, raw configuration or raw logs in Git or logs.

## D3 recovery token reuse and rotation — 2026-12-05

The operator approved reusing a valid, correctly scoped recovery token until it expires and replacing it sooner if exposure is suspected or its permissions change. Operator direction (verbatim): "yes do that now and this should fan out into all documentation that makes reference to it and all GitHub issues with the right framinng"

This supersedes the earlier per-run rotation rule and the operator manual's post-run deletion step. Check that the token is active and will remain valid through the expected run. Keep its short expiry, the PMCP-app-only Individual Access App Admin scope, the account Access: Organizations Write and Access: Users Read scopes, and custody only in the protected environment's independent Linux recovery job. Revoke a superseded token when replacing it. A token's reuse does not carry forward authorization for another `signin` or `live` run, or change either environment review.

The operator separately approved one new `signin` run. It may use the existing valid recovery token under this amendment. CI evidence and the approved preflight are still required for the exact dispatched main commit.

## Bot Fight Mode during Phase 86 sign-in — 2026-12-06

**Finding (read-only, operator-authorized Cloudflare API use, 2026-12-06).** Every Phase 86 `signin` run on 2026-12-05 stalled after a successful PIN. Access authentication logs record each login as allowed. The zone's security events record a Bot Fight Mode `managed_challenge` (HTTP 403) on `GET pmcp.gunesis.net/cdn-cgi/access/authorized` from AS8075 for every run, so the headless browser never returned to the OAuth flow. Bot Fight Mode is zone-wide on the Free plan and cannot be skipped by WAF custom rules or Page Rules ([Cloudflare docs](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)).

**Operator decision (verbatim):** "so then update these git workflows to turn of the bot fight zones during testing using the CloudFlare API, and if any step fails to turn it back on or it the workflow succeeds to turn it back on"

**Implementation.** The Windows Phase 86 controller job turns Bot Fight Mode off for the `gunesis.net` zone immediately before the run and turns it back on in a final step that runs whatever the outcome (`scripts/phase86-bot-fight-mode.mjs`). Disabling changes only `fight_mode` and verifies no other setting changed. Restoring always leaves Bot Fight Mode on, with bounded retries. The step uses a new environment secret, `PMCP_PHASE86_ZONE_TOKEN`, scoped to Zone Bot Management edit on `gunesis.net` only, held in the protected `phase86-live` environment. Residual risk: if the runner is lost before the final step, Bot Fight Mode stays off until the next run's restore or a manual change; the other zone protections stay on throughout. This does not authorize any other zone or security setting change.

## D3 recovery token without expiry — 2026-12-06

**Finding (read-only, operator-authorized Cloudflare API use, 2026-12-06).** The recovery token's last accepted calls were at 21:48:59 UTC (`revoke_user`) and 21:50:15 UTC (users and active sessions) on 2026-12-05. Its next uses, by the recovery runs at 22:02 and 22:25 UTC, left no account audit log entry, and each recovery step ended `phase86-recovery-unconfirmed` within two seconds. The token had been created to expire at the end of the run day, which in the operator's time zone is 22:00 UTC.

**Operator decision (verbatim):** "I am overwriting that decision, out of scope and later we can introduce a git workflow job to rotate tokens"

This amends the [D3 reuse and rotation amendment](#d3-recovery-token-reuse-and-rotation--2026-12-05): the recovery token no longer keeps a short expiry. The operator replaced it on 2026-12-05 with an account API token `pmcp-phase86-recovery` with no expiration and no IP filtering, scoped exactly as D3 requires: account Access: Organizations Write and Access: Users Read, and Individual Access App Admin on the PMCP Access application only. Everything else in D3 is unchanged: custody only in the `phase86-live` environment's independent Linux recovery job, replacement sooner if exposure is suspected or permissions change, revocation of a superseded token, and no carried-forward authorization for any `signin` or `live` run. A workflow job to rotate the Phase 86 tokens is out of scope and deferred to [#23](https://github.com/gunesis-game/pmcp/issues/23). Residual risk: a leaked recovery token stays usable until it is deleted.

## First passing signin run — 2026-12-06

**Run.** [47584553807](https://github.com/gunesis-game/pmcp/actions/runs/47584553807), attempt 1, on `main` at `29aad3c` (CI evidence from [47584200654](https://github.com/gunesis-game/pmcp/actions/runs/47584200654)), approved by the operator and dispatched by them. Every job passed.

**Observed sequence (fixed labels only).** The workflow identity's email PIN sign-in completed with the PIN email matched to the run's own request. Cloudflare Managed OAuth then showed its consent page on `pmcp.gunesis.net/cdn-cgi/access/oauth/consent`: HTTP 2xx, one form submitted by GET, Approve and Deny buttons, naming PMCP. The strict consent check approved it ([GET decision](https://github.com/gunesis-game/pmcp/commit/b90f911)), Access redirected to the D1 loopback callback, and the controller discarded the authorization code unused. Browser cleanup passed, the controller reported clean completion, Bot Fight Mode was restored, and the recovery job stood down without revoking.

**Operator confirmation.** Asked whether the PIN email subject was `Cloudflare Access login code for pmcp.gunesis.net`, the operator answered: "Yes, it matched". No code or email content was shared.

**Harness fixes that led here.** `ca1f109` accepts the consent page on the application domain; `b90f911` accepts its GET submission only to `/cdn-cgi/access/oauth/` on that origin; `8dcf36a` retries read-only browser checks after the PIN and reports the WebDriver error type; `29aad3c` reads the form's real `action`, `method`, `target` and `elements` values, which the consent page's named controls otherwise shadow (runs 47582617033 and 47583684590 failed on this).

**State after the run.** Cloudflare showed Bot Fight Mode on and one active Access session for the workflow identity: the sign-in session, not an OAuth grant. A clean `signin` run does not revoke it by design; it expires on its own.

This qualifies `signin` for [#20](https://github.com/gunesis-game/pmcp/issues/20). It does not enable `live`, carries no approval for another run, and records no S1–S6 acceptance.

## Stage 3 qualification build — 2026-12-06

**Operator instruction (verbatim):** "Finish Stage 3 first", after being told that the passing `signin` run did not yet show recovery after deliberate whole-runner loss, dispatch timing on the hosted runner, or the Gmail `email` claim, and that enabling `live` waits for Stage 3.

**Email claim.** While activation is gated (`PMCP_FREE_TIER_VERIFIED=false`) the Worker answers 503 before it verifies an Access assertion, so a Worker response cannot show the claim. After the callback, the `signin` controller opens `https://pmcp.gunesis.net/mcp` once in the signed-in browser, reads the Access application token from the `CF_Authorization` cookie (secure, HttpOnly, PMCP host only) and checks it with the Worker's rules (`scripts/phase86-access-assertion.mjs`): RS256 signature against the team domain's published certs, issuer, the single audience in `wrangler.json`, `type` `app`, subject, expiry, and an `email` claim that is a Gmail address whose fingerprint is the workflow identity's. The token stays in the controller's memory, is erased after the check and is never logged; only fixed labels are reported. Limitation: this is the browser session's application token, not the assertion Access derives from a Managed OAuth access token, which only a `live` run produces.

**Dispatch timing.** With the browser still open, as in a live run, the controller then waits for the live schedule (revocation reference + 5, 15, 30, 60, 90, 120 and 180 s) with the live scheduler and requires each dispatch within 250 ms after its target, the controller's own tolerance (now shared constants in `tests/fixtures/phase86-controller.mjs`). No request is sent at the dispatches. The worst lateness is reported only as a bucket.

**Whole-runner loss.** A `runner_loss` workflow input (`signin` only) ends a passing run by turning Bot Fight Mode back on and shutting the Windows runner down (`Stop-Computer -Force`) instead of marking clean completion. The workflow identity's Access session is still active, so the independent recovery job must find the controller unconfirmed and run its existing revocation: `revoke_user` for the workflow identity, then no session after the documented bound, with app-wide containment as fallback. In `signin` mode the recovery job's request steps no longer wait for a request (a `signin` run never sends one) and cannot time out during the longer run. The recovery job now also restores Bot Fight Mode after the controller ends, using the same zone token in the same protected environment, which closes the residual risk recorded in the [Bot Fight Mode decision](#bot-fight-mode-during-phase-86-sign-in--2026-12-06) for a lost runner.

Each Stage 3 run still needs its own approval on [#5](https://github.com/gunesis-game/pmcp/issues/5). This changes no acceptance requirement and does not enable `live`.

## Stage 3 signin run without the drill — 2026-12-06

**Run.** [47588567504](https://github.com/gunesis-game/pmcp/actions/runs/47588567504), attempt 1, `signin` on `06895f7` with `runner_loss` false, approved and dispatched by the operator. Every job passed.

**Shown (fixed labels only).** After the same sign-in and consent sequence as the [first passing run](#first-passing-signin-run--2026-12-06), the controller read the browser's Access application token and it passed every Worker rule (`assertion-email-claim-gmail`): signed by the team domain, PMCP audience, type `app`, unexpired, with the workflow identity's Gmail `email` claim. It then dispatched the live schedule (seven dispatches over 180 s) with every dispatch within 250 ms of its target and the worst under 50 ms (`dispatch-timing-within-250ms`, `dispatch-max-lateness-under-50ms`). Browser cleanup passed, the controller marked clean completion, both Bot Fight Mode restores reported it on, and recovery stood down without revoking.

**Not shown.** Recovery after deliberate whole-runner loss: the drill input was not set. Stage 3 still needs one approved `signin` run with `runner_loss` ticked.

**State after the run.** Bot Fight Mode on; two active Access sign-in sessions for the workflow identity (this run's and the previous run's), neither an OAuth grant. The drill's recovery revocation removes every session of that identity.

## Stage 3 runner-loss drill — 2026-12-06

**Run.** [47589427428](https://github.com/gunesis-game/pmcp/actions/runs/47589427428), attempt 1, `signin` on `1de229e` with `runner_loss` ticked, approved and dispatched by the operator.

**Controller (Windows).** *Execute Phase 86 run* passed, which requires the full `signin` qualification: sign-in, code discarded unused, the Gmail `email` claim check and every dispatch within 250 ms. *Turn Bot Fight Mode back on* passed (Cloudflare audit log: update at 00:49:45 UTC). *Confirm clean Phase 86 completion* was skipped and *Lose this runner deliberately* started. That step would have failed with "The runner survived the drill." after 600 s had the runner survived; at 01:01 UTC, about 12 minutes later, GitHub still showed it in progress with no further output, so the runner was gone. The controller's step logs are not available until GitHub closes the lost job.

**Recovery (Linux, independent).** The request step held the arming position for its full 300 s and the watch for its full 420 s without the controller completing, so the watch returned `required` (00:58:06). *Revoke when controller cleanup is unconfirmed* then called `revoke_user` for the workflow identity and, after the documented bound plus margin, found no remaining session (`phase86-recovery-identity-revoked`, 00:59:25); app-wide containment was not needed. *Turn Bot Fight Mode back on after the controller* found it already on (`phase86-bot-fight-on`).

**State after the run (read-only, operator-authorized Cloudflare API).** Bot Fight Mode on; the workflow identity has no active Access session (two before the run, plus this run's).

**Stage 3 assessment.** With the [first passing run](#first-passing-signin-run--2026-12-06) and the [run without the drill](#stage-3-signin-run-without-the-drill--2026-12-06), every Stage 3 item in [#5](https://github.com/gunesis-game/pmcp/issues/5) has been shown on the hosted runner: unattended email PIN sign-in with the code discarded unused, recovery revocation from a separate runner after deliberate whole-runner loss, dispatch within the 250 ms tolerance, and the Gmail `email` claim on the Access application token (with the limitation recorded in the [build entry](#stage-3-qualification-build--2026-12-06)). This does not enable `live` and carries no approval for a `live` run.

## Closing the lost drill controller — 2026-12-06

**Finding.** After the [runner-loss drill](#stage-3-runner-loss-drill--2026-12-06), GitHub kept the shut-down controller job open well past its 15-minute timeout, so the run stayed in progress and held the workflow's concurrency group (`e2e-cloudflare-oauth`, no cancel-in-progress), which would queue the next `signin` or `live` run behind it. The operator asked: "you need to fix the hangup".

**Change.** A `runner_loss`-only job, *Close the lost drill controller*, runs after the recovery job. If the controller job is still open it calls GitHub's force-cancel for this run; if GitHub has already closed it, it does nothing. It has `actions: write` and no secrets or checkout, and is the only job with that permission. It never runs for `live`, where the evidence job must still run after a lost controller. The drill's evidence is the step results on the run page; a force-cancelled lost job may never publish its step logs. Run 47589427428 itself was left as it was: force-cancelling it from the agent's session was not permitted there.

## Live mode enabled — 2026-12-06

**Instruction.** After Stage 3 was complete and the drill hangup was fixed, the operator said: "continue with Live".

**Change.** The workflow preflight now accepts `live`, which [#20](https://github.com/gunesis-game/pmcp/issues/20) allowed once per-identity S1–S3 were implemented; Stage 3 then showed them on the hosted runner ([drill](#stage-3-runner-loss-drill--2026-12-06)). `runner_loss` stays `signin`-only. In `live` mode the controller now prints the same fixed sign-in checkpoint labels as `signin`, filtered by the same allowlist, so a failed sign-in can be diagnosed; the S6 evidence projection is unchanged. Nothing else in the `live` path changed: it was already wired to the approved preflight snapshot, the S1/S3 status channel to the recovery runner, and the evidence job.

**Why a gated Worker does not block the run.** With `PMCP_FREE_TIER_VERIFIED=false` the Worker answers an admitted request with `503 Request unavailable.`; the controller classifies that as `worker-admitted` and Access's `401 invalid_token` challenge as `access-rejected`, so S1–S6 are observable without activation. No gate changes.

**Not authorized by this change.** A `live` run. It is Stage 4 and needs its own approval on [#5](https://github.com/gunesis-game/pmcp/issues/5), dispatched by the operator, then both environment reviews. No acceptance requirement changes.

## First live run — 2026-12-06

**Run.** [47628901975](https://github.com/gunesis-game/pmcp/actions/runs/47628901975), attempt 1, `live` on `72153ed`, dispatched by the operator, who approved all three `phase86-live` reviews (snapshot, controller, recovery). No written approval for this run was posted on [#5](https://github.com/gunesis-game/pmcp/issues/5); the operator's instruction before it was "continue with Live". Every job passed (`phase86-live-pass`); *Close the lost drill controller* was skipped as designed.

**Sign-in.** Same sequence as the `signin` runs: email PIN matched to the run's request, Managed OAuth consent (one GET form, names PMCP) approved, loopback callback reached, browser cleanup passed. This time the code was exchanged.

**S6 evidence (the commit's `refs/notes/ci-evidence` note, reduced field list).** Outcome `pass`; one public client (auth `none`, grants `authorization_code`, `refresh_token`); per-run fingerprints of the access and refresh tokens; clock offset 0 s.
- Baseline at issuance + 0.172 s: `worker-admitted` (the gated Worker's 503).
- S1: the workflow identity had 0 sessions before issuance; the recovery runner confirmed the issued session; revocation requested at issuance + 4.546 s.
- S3: `revoke_user` for the workflow identity, issued by the recovery runner, acknowledged 2.751 s after the request (budget 5 s).
- S4: the exact original access token was `access-rejected` (Access 401 `invalid_token` with PMCP's resource metadata) at every probe, r + 5, 15, 30, 60, 90 and 120 s, each dispatched within 13 ms of its target; first rejection 5.118 s after the request.
- S5: the single redemption of the unused original refresh token at r + 180 s returned `invalid_grant`; the client, endpoint and token were the issued ones, the token was minutes old and never used.
- Configuration digest (OAuth configuration and policies) identical before and after.
- Cleanup: controller revocation and browser destruction confirmed, recovery watch clear, fallback revoke not needed.

**Not shown or limited.**
- S2 is `not-exercised`: its path runs only on an ambiguous issuance, which did not occur. Its stated prerequisite, that `revoke_user` rejects Managed OAuth credentials, is what S3–S5 show here.
- Non-interference: the other admitted identity had 0 sessions before and after the revoke, so "unchanged" was observed but does not show a live session surviving.
- The Gmail `email` claim on the assertion Access derives from a Managed OAuth access token is still unobserved: the gated Worker answers 503 before it verifies an assertion ([Stage 3 limitation](#stage-3-qualification-build--2026-12-06)).
- The evidence marks the disclosure review and live acceptance as pending review.

**State after the run (read-only, operator-authorized Cloudflare API).** Bot Fight Mode on; both admitted Gmail identities have 0 active Access sessions.

This entry records observations only. Acceptance of S1–S6 is the operator's decision on [#5](https://github.com/gunesis-game/pmcp/issues/5).

## Operator session during live runs — 2026-12-06

**Finding.** In the [first live run](#first-live-run--2026-12-06) the operator identity had 0 Access sessions before and after the revoke, so S3 non-interference ("the operator identity's session list is unchanged by the revoke") was met as written but did not show a live session surviving a per-identity revoke. The operator manual had no step that gives the operator identity a session before a `live` run.

**Decision.** Asked whether to add one, the operator said: "Yes, add it". Before each `live` run the operator signs in to `https://pmcp.gunesis.net/mcp` with their own Gmail and stays signed in until the run ends. S3 non-interference is shown only when the live evidence reports at least one session for the other identities before the revoke and `other identities unchanged after revoke: true`; a run with 0 such sessions does not show it. This tightens how S3 is evidenced; no acceptance requirement is weakened and no gate changes. The [operator manual](../phase-86-operator-manual.md#before-each-signin-or-enabled-live-run) carries the step.

**Evidence label.** The operator then approved making the live evidence agree ("Yes, change it"): `non-interference` now reads `observed` only when the other identities had at least one session before the revoke and were unchanged after it, and `not-observed (no other sessions)` when they had none. The [first live run](#first-live-run--2026-12-06) would now read `not-observed (no other sessions)`; its note is left as written.

## Second live run, with an operator session — 2026-12-06

**Run.** [47631062268](https://github.com/gunesis-game/pmcp/actions/runs/47631062268), attempt 1, `live` on `7f9e684`, dispatched by the operator at 09:03:21 UTC, who approved all three `phase86-live` reviews. Following the [new manual step](#operator-session-during-live-runs--2026-12-06), the operator identity signed in at 09:02:53 UTC. Every job passed (`phase86-live-pass`). As with the first run, no written approval for this run was posted on [#5](https://github.com/gunesis-game/pmcp/issues/5).

**S6 evidence (the commit's note).** Outcome `pass`; one public client (auth `none`, grants `authorization_code`, `refresh_token`); per-run fingerprints; clock offset 1 s.
- Baseline at issuance + 0.149 s: `worker-admitted`.
- S1: the workflow identity had 0 sessions before issuance; the recovery runner confirmed the issued session; revocation requested at issuance + 5.835 s.
- S3: `revoke_user` from the recovery runner, acknowledged 2.146 s after the request.
- Non-interference: the other identity had 1 session before the revoke and it was unchanged after (`non-interference: observed` under the tightened rule).
- S4: the exact original access token was still `worker-admitted` at r + 5 s, then `access-rejected` at r + 15, 30, 60, 90 and 120 s; first rejection 15.08 s after the request, inside the 60 s bound and sustained. Dispatches within 4 ms of target.
- S5: the single redemption of the unused original refresh token returned `invalid_grant`.
- Configuration digest unchanged (same value as the first live run); controller revocation and browser destruction confirmed; fallback revoke not needed.

**Not shown or limited.** S2 `not-exercised` (no ambiguous issuance). The Gmail `email` claim on the Managed OAuth assertion is still unobserved while the Worker is gated. Disclosure review and live acceptance are marked pending.

**State after the run (read-only, operator-authorized Cloudflare API).** Bot Fight Mode on; the workflow identity has 0 active Access sessions; the operator identity still has its 1 session.

This entry records observations only. Acceptance of S1–S6 is the operator's decision on [#5](https://github.com/gunesis-game/pmcp/issues/5).

**Continued in** [phase-86-live-runs-2026-12-06.md](phase-86-live-runs-2026-12-06.md); this file is closed to new entries.
