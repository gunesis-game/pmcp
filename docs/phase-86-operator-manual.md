# Phase 86 operator manual

> [Docs map](README.md) · [Decision register](decisions.md) · [Per-identity record](records/phase-86-per-identity-revocation-2026-12-05.md)

> **Replaced (2026-12-06):** `e2e-cloudflare-oauth.yml` was deleted at [#24](https://github.com/gunesis-game/pmcp/issues/24) step 5. Every release candidate now runs `e2e-oauth2.yml` with no operator steps ([deployment](deployment.md#workflows)). This page is kept for history until step 7 retires it.

What you, the operator, did to run the Phase 86 end-to-end workflow (`E2E · Cloudflare OAuth revocation`, [e2e-cloudflare-oauth.yml](../.github/workflows/e2e-cloudflare-oauth.yml)). The rules behind each step are in the linked decisions; this page only says what to do.

**Current state (2026-12-06):** all four modes pass the mode check. `signin` first passed on 2026-12-06 ([record](records/phase-86-per-identity-revocation-2026-12-05.md#first-passing-signin-run--2026-12-06)), Stage 3 was completed the same day, and `live` was then enabled ([record](records/phase-86-per-identity-revocation-2026-12-05.md#live-mode-enabled--2026-12-06)). Each `signin` or `live` run still requires its own approval, a valid D3 recovery token, and both environment reviews.

## At a glance

| Mode | What it does | Contacts Cloudflare or Gmail | Your approvals |
| --- | --- | --- | --- |
| `dry` | Synthetic rehearsal; records a dry evidence note | No | None |
| `credentials` | Checks the Gmail secrets are present and well-formed | No | 1 environment review |
| `signin` | Signs in once as the workflow identity, discards the code unused, checks the Access token's Gmail email claim and measures dispatch timing (about 5 minutes). With **runner_loss** ticked, it then shuts its own runner down so recovery must revoke (Stage 3 drill) | Yes | Approval of the run on [#5](https://github.com/gunesis-game/pmcp/issues/5), then 2 environment reviews |
| `live` | Full S1–S6 revocation run (up to about 20 minutes); the controller log shows the same sign-in checkpoints as `signin` | Yes | Approval of the run on [#5](https://github.com/gunesis-game/pmcp/issues/5), then 2 environment reviews |

You never need the Cloudflare dashboard during a run. Use it when a Cloudflare token needs replacement.

## Setup (done)

Completed 2026-12-05 ([#22](https://github.com/gunesis-game/pmcp/issues/22)); nothing to do before a run:
- GitHub environment `phase86-live`: deployments from `main` only, you (`gunesis-game-owner`) as required reviewer, self-review allowed. Keep "Prevent self-review" **off**, or you cannot approve your own runs.
- Environment secrets `PMCP_GMAIL_ADDRESS` and `PMCP_GMAIL_APP_PASSWORD` (workflow identity's mailbox).
- Environment secret `PMCP_PHASE86_PREFLIGHT_TOKEN`: Cloudflare token `pmcp-phase86-preflight`, Read only: Workers Scripts, Access: Apps and Policies, Access: Identity Providers, on the PMCP account ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#phase-86-preflight-read-credential--2026-12-05)). Every run's preflight checks that it works and that only PMCP admits the workflow identity.

**Replacing the preflight token** (before it expires, about a year after creation):
1. Cloudflare dashboard → your PMCP account → **Manage Account → Account API tokens** → **Create a token** → name `pmcp-phase86-preflight`, custom (no template).
2. One policy block on your PMCP account with the three permissions above, each **Read**. Expiration is optional; leave IP address filtering at **All IP addresses allowed**.
3. **Review token** → check the summary → create it → copy the secret (shown once).
4. Store it, replacing the old value: `gh secret set PMCP_PHASE86_PREFLIGHT_TOKEN --env phase86-live -R gunesis-game/pmcp` prompts for the value without showing it.
5. Delete the old token in Cloudflare.

### Bot Fight Mode token

Provisioned 2026-12-05. The controller turns Bot Fight Mode off for `gunesis.net` only while it runs and always turns it back on ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#bot-fight-mode-during-phase-86-sign-in--2026-12-06)). It uses a separate Cloudflare token. To replace it:
1. **Manage Account → Account API tokens** → **Create a token** → name `pmcp-phase86-bot-fight`, custom.
2. One policy block: **Zone**, specific zone `gunesis.net` only, permission **Bot Management: Edit**. IP address filtering: **All IP addresses allowed**.
3. Create it, then store it: `gh secret set PMCP_PHASE86_ZONE_TOKEN --env phase86-live -R gunesis-game/pmcp`, and delete the old token.

If a run ends without its "Turn Bot Fight Mode back on" step passing, turn it back on under **Security → Settings → Bot traffic** in the Cloudflare dashboard.

## Before each `signin` or enabled `live` run

1. **Approve the run** in a comment on [#5](https://github.com/gunesis-game/pmcp/issues/5) (or tell the agent in chat, who records it). Each genuine run needs its own approval.
2. **Check the recovery credential** ([D3 amendment](records/phase-86-per-identity-revocation-2026-12-05.md#d3-recovery-token-reuse-and-rotation--2026-12-05)). Reuse the existing token if it is active, correctly scoped and valid through the expected run. Replace it at expiry or sooner if exposure is suspected or its permissions change.
3. **`live` only: be signed in to PMCP yourself.** Shortly before you dispatch, open `https://pmcp.gunesis.net/mcp` in your own browser and sign in with your own Gmail (email PIN). The page then shows "Request unavailable."; that is expected while activation is gated. This gives your identity an active Access session, so the run can show that revoking the workflow identity leaves your session alone (S3 non-interference). Do not sign out until the run has finished. The run's live evidence must show `other identities before revoke` with at least 1 session and `other identities unchanged after revoke: true`; with 0 sessions, non-interference is not shown ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#operator-session-during-live-runs--2026-12-06)).

### Replacing the recovery token

The current token, `pmcp-phase86-recovery`, has no expiration ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#d3-recovery-token-without-expiry--2026-12-06)); automatic rotation is deferred to [#23](https://github.com/gunesis-game/pmcp/issues/23). Replace it if exposure is suspected or its permissions change:
1. **Manage Account → Account API tokens** → **Create a token** → name `pmcp-phase86-recovery`, custom, expiration **No expiration**.
2. Two policy blocks:
   - your PMCP account (entire account): *Access: Organizations Write* and *Access: Users Read*;
   - **Access Apps** → `PMCP` only: *Individual Access App Admin*.

   Nothing else: no *Access: Apps Read*, and no account-wide app write. IP address filtering: **All IP addresses allowed**.
3. Store it as the `phase86-live` environment secret `PMCP_PHASE86_RECOVERY_TOKEN` (`gh secret set PMCP_PHASE86_RECOVERY_TOKEN --env phase86-live -R gunesis-game/pmcp`) and delete the superseded token. Only the Linux recovery runner receives this secret.

## Running the workflow

GitHub → Actions → **E2E · Cloudflare OAuth revocation** → Run workflow → branch `main` → choose the mode → Run. Leave **runner_loss** unticked except for the Stage 3 drill below; the run refuses it with any mode but `signin`. Leave **ambiguous_issuance** unticked except for the S2 drill below; the run refuses it with any mode but `live`.

The run refuses to start unless `main` is unchanged since dispatch and CI passed for that exact commit. If you pushed in between, wait for CI and dispatch again.

### `dry`
No approvals. Green means the synthetic rehearsal passed and its evidence note was recorded.

### `credentials`
Approve the one `phase86-live` review when GitHub asks (the yellow **Review deployments** button on the run page). Green means both Gmail secrets are present and well-formed. Nothing is sent to Gmail.

### `signin` and enabled `live` runs

1. **First review — let the preflight read Cloudflare.** Approve the `phase86-live` review for the **Phase 86 preflight snapshot** job. It only reads; nothing is signed in.
2. **Read the run summary.** The preflight job lists what it found, without email addresses ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#per-run-approved-preflight-snapshot--2026-12-05)):
   - the active Worker version and when it was deployed;
   - how many identities PMCP admits, and their fingerprints;
   - whether the workflow identity is one of them, and whether any other Access application admits it;
   - the activation gate (`PMCP_FREE_TIER_VERIFIED` must be `false`), callbacks, and workers.dev/preview settings.

   Anything unexpected is flagged, and the snapshot job then fails: the run stops and there is nothing to approve. If nothing is flagged and the version is the one you expect, continue. If the version is not the one you expect, reject the second review.
3. **Second review — approve the snapshot.** Approve the `phase86-live` review for the **Windows Phase 86 controller** and **Phase 86 independent recovery** jobs (GitHub shows them together). This approval makes the summary's values the approved ones. The live runner checks Cloudflare against them before sign-in and again before the code exchange, and stops on any change.
4. **Wait.** Do not re-run, cancel or approve anything else. A `signin` run takes about 5 minutes after approval, a drill run about 12, and a `live` run up to about 20. Never use **Re-run jobs**: only attempt 1 is accepted, and a re-run is refused.

### Stage 3 drill (`signin` with runner_loss)

Stage 3 ([#5](https://github.com/gunesis-game/pmcp/issues/5)) needs one `signin` run that also proves recovery after the whole Windows runner is lost. Dispatch `signin` with **runner_loss** ticked; approvals and reviews are the same as any `signin` run. After a passing sign-in, email claim check and timing measurement, the controller turns Bot Fight Mode back on and shuts its runner down instead of marking clean completion. GitHub can keep the lost controller job open for a long time, so once recovery has finished, the *Close the lost drill controller* job force-cancels the run. **The run then ends cancelled (or red, if GitHub closed the lost job first); that is expected.** It passed the drill when:
- the controller log shows the sign-in checkpoints through `browser-cleanup-passed`, `assertion-email-claim-gmail`, `dispatch-timing-within-250ms` and `phase86-runner-loss-drill`, and the controller job failed without reaching *Confirm clean Phase 86 completion*;
- the recovery job's *Revoke when controller cleanup is unconfirmed* step passed with `phase86-recovery-identity-revoked`;
- its *Turn Bot Fight Mode back on after the controller* step passed;
- *Close the lost drill controller* printed `phase86-drill-force-cancel` or `phase86-drill-controller-closed`.

The controller's own step logs may never appear for a cancelled lost job; the step results on the run page are the evidence.

If the controller log ends with "The runner survived the drill.", the shutdown did not happen; tell the agent.

### S2 drill (`live` with ambiguous_issuance)

S2 must be seen running ([decision](records/phase-86-live-runs-2026-12-06.md#s2-must-run-in-a-live-run--2026-12-06)). Dispatch `live` with **ambiguous_issuance** ticked; approvals, reviews and your own sign-in are the same as any `live` run. The controller signs in, exchanges the code once and throws the result away unused, then stops. The recovery job finds the controller unconfirmed and revokes the workflow identity once, then checks its sessions are gone. It takes about 5 to 8 minutes. It passed the drill when:
- the controller's *Execute Phase 86 run* step passed and printed `phase86-s2-drill-handed-to-recovery`, and *Confirm clean Phase 86 completion* was skipped;
- the recovery job's *Revoke when controller cleanup is unconfirmed* step passed with `phase86-recovery-identity-revoked` (`phase86-recovery-acknowledged` means app-wide containment ran instead, which is not S2);
- the live evidence shows `outcome: failed (ambiguous-issuance)`, `S2 recovery (recovery runner): cleared` with at least 1 session before `revoke_user`, and `S2: observed (induced by the drill)`.

The run can show green although the controller reports a failed outcome: that failure is the drill.

## Reading the result

The PIN email subject is `Cloudflare Access login code for pmcp.gunesis.net` (confirmed on the first passing `signin` run). Never share the code or the email contents.

| You see | Meaning | What to do |
| --- | --- | --- |
| All jobs green | The run passed its checks | Tell the agent; it reviews the evidence before anything is recorded as accepted |
| Drill run cancelled or red, as described in the Stage 3 drill section | Expected for runner_loss | Tell the agent; it reviews the drill evidence |
| **Record live evidence** job (`live` only) | Writes the reduced S6 record to the run summary and the commit's evidence note, pass or fail. It shows observations, not acceptance. Publishing it automatically is approved: its fixed field list, client ID included, is the S6 disclosure review ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#s6-disclosure-review-by-fixed-field-list--2026-12-05)) | Nothing; the agent reviews it |
| Live evidence shows `S2: exercised, not cleared (containment)` | Recovery could not confirm the workflow identity's sessions were gone and revoked every identity's tokens app-wide. Your own sessions were signed out too | Tell the agent before any further run |
| Live evidence shows `other identities before revoke: … 0 sessions` and `non-interference: not-observed (no other sessions)` | You were not signed in during the run, so S3 non-interference is not shown even if the run is green | Tell the agent; a further `live` run needs a new approval |
| Preflight or snapshot failed | Cloudflare or GitHub state differed from what is required | Read the summary; fix the state or ask the agent. Nothing was signed in |
| Live job failed on timing | The revocation acknowledgement or a probe missed its time window | A demonstrated timing blocker, not a reason to retry ([decision](records/phase-86-per-identity-revocation-2026-12-05.md#controller-revocation-request-channel--2026-12-05)). Tell the agent |
| Recovery job ran *Revoke when controller cleanup is unconfirmed* | The controller could not confirm cleanup, so recovery revoked independently | Check that step's result and tell the agent before any further run |
| Recovery revoke failed | Tokens may still be valid | Treat as urgent: tell the agent; containment is app-wide token revocation |

## After each run

1. Keep the recovery token available for later approved runs while it remains valid under D3.
2. Leave the preflight token in place.
3. Do not start another `signin` or `live` run without a new approval.

## What you never need to do

- Visit the Cloudflare dashboard during a run, or copy values from it.
- Paste any token, password or PIN into chat, issues or files.
- Change `PMCP_FREE_TIER_VERIFIED`, the activation gates or the Access callbacks for a run.
