# Phase 86 live runs and S2 drill (2026-12-06 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Continues the Phase 86 history in [phase-86-per-identity-revocation-2026-12-05.md](phase-86-per-identity-revocation-2026-12-05.md), which reached the size limit; its last entries record the [first](phase-86-per-identity-revocation-2026-12-05.md#first-live-run--2026-12-06) and [second](phase-86-per-identity-revocation-2026-12-05.md#second-live-run-with-an-operator-session--2026-12-06) `live` runs.

## S2 must run in a live run — 2026-12-06

**Context.** In both `live` runs S2 was `not-exercised`: S2 (per-identity unknown-grant recovery) runs only after an ambiguous issuance, and both issuances were clean. Its stated precondition, that `revoke_user` rejects Managed OAuth credentials, was shown by S3–S5 of the [second run](phase-86-per-identity-revocation-2026-12-05.md#second-live-run-with-an-operator-session--2026-12-06). Asked whether to accept S2 on that basis or require it to run, the operator answered: "I require it to actually runn".

**Decision.** S2 is accepted only from a `live` run in which an ambiguous issuance actually happened and the recovery runner performed S2 against it: `revoke_user` once for the workflow identity, then the workflow identity's session list shows no PMCP session after the documented bound plus margin, with app-wide `revoke_tokens` as the containment if not. The run must show at least one session for the workflow identity before the revoke. Evidence that S3–S5 work does not by itself satisfy S2. No acceptance requirement is weakened.

## S2 drill and a single revoke for unknown grants — 2026-12-06

**Finding.** Before this change, an ambiguous issuance in a `live` run led to two `revoke_user` calls. The controller asked the recovery runner to revoke through the status channel, but the recovery runner was still waiting for the S1 request, so the ask timed out and was served later. The recovery runner's fallback then revoked again before checking the sessions. S2 allows one call and no retries.

**Change.**
- After an ambiguous issuance the controller requests no revocation. The recovery runner finds the controller unconfirmed and performs S2 in its fallback step: it counts the workflow identity's sessions, calls `revoke_user` once, waits the 75 s bound, and requires no remaining session; otherwise app-wide `revoke_tokens` (containment). It reports two fixed outputs, `s2` (`cleared` or `containment`) and `s2_before` (the session count before the revoke).
- New workflow input `ambiguous_issuance` (S2 drill), accepted only with `live`. The controller signs in, exchanges the code once for real, so Cloudflare issues a grant, then wipes the response unread and treats the issuance as ambiguous. It never holds the grant's credentials, makes no probe and no refresh. This stays within the per-run issuance budget (one registration, one exchange, no refresh). A drill run passes its controller step only as an ambiguous issuance with the browser destroyed (`phase86-live-s2-drill`). The run writes no clean-completion marker, so recovery runs S2.
- The live evidence gains two fixed lines, `drill:` and `S2 recovery (recovery runner):` with the result and the session count before the revoke. `S2:` reads `observed` only after an ambiguous issuance that recovery cleared with at least one session before the revoke, and is marked `(induced by the drill)` for a drill run. Otherwise it reads `not-exercised`, `exercised, not cleared (…)` or `not-observed (no session to clear)`. These two lines extend the S6 field list and need the operator's disclosure review.

**Limitation.** The drill induces the ambiguity; Cloudflare's response is genuine but deliberately unused. The workflow identity's session before the revoke may also come from its browser sign-in, as with S1: sessions of one identity cannot be told apart. The drill shows that S2 clears every session of the identity without knowing the grant, not which session belonged to the discarded grant.

**Not authorized by this change.** A drill run. It is a `live` run and needs its own approval on [#5](https://github.com/gunesis-game/pmcp/issues/5), dispatched by the operator.

## First S2 drill run — 2026-12-06

**Run.** [47633031775](https://github.com/gunesis-game/pmcp/actions/runs/47633031775), attempt 1, `live` with `ambiguous_issuance` on `07d9037`, dispatched by the operator at 09:25:24 UTC, who approved the three `phase86-live` reviews. The operator identity signed in at 09:25:16 UTC. Every job passed. As with the two earlier `live` runs, no written approval for this run was posted on [#5](https://github.com/gunesis-game/pmcp/issues/5).

**Controller.** Sign-in completed (PIN email matched, consent approved, callback completed, browser cleanup passed). The single exchange happened and its response was discarded unused; the step printed `phase86-s2-drill-handed-to-recovery`. *Confirm clean Phase 86 completion* was skipped, so no clean-completion marker was written. Bot Fight Mode was turned off for the sign-in and restored.

**Recovery runner.** No revocation was requested through the status channel (`phase86-recovery-not-requested`). The fallback step found the controller unconfirmed and performed S2: 1 workflow-identity session before the revoke, one `revoke_user`, the 75 s bound plus margin (the step ran 09:27:00 to 09:28:22 UTC), then no session left (`phase86-recovery-identity-revoked`). App-wide `revoke_tokens` was not needed.

**S6 evidence (the commit's note).** Outcome `failed (ambiguous-issuance)`, which is the drill. One public client (auth `none`, grants `authorization_code`, `refresh_token`); workflow sessions before issuance 0; `drill: ambiguous-issuance (exchanged grant discarded unused)`; `S2 recovery (recovery runner): cleared, workflow sessions before revoke_user 1`; `S2: observed (induced by the drill)`. Configuration digest unchanged (same value as both earlier `live` runs). Fingerprints, probes, refresh, S1, S3–S5 and non-interference are `not-observed`, as expected for a drill: those were shown by the [second `live` run](phase-86-per-identity-revocation-2026-12-05.md#second-live-run-with-an-operator-session--2026-12-06).

**Not shown or limited.** The [drill limitation](#s2-drill-and-a-single-revoke-for-unknown-grants--2026-12-06) applies: the session cleared may be the browser sign-in's rather than the discarded grant's. The two new evidence lines and the run's evidence still need the operator's disclosure review; live acceptance is pending.

**State after the run (read-only, operator-authorized Cloudflare API).** Bot Fight Mode on; the workflow identity has 0 active Access sessions; the operator identity has 2, so S2 did not sign the operator out.

This entry records observations only. Acceptance of S1–S6 is the operator's decision on [#5](https://github.com/gunesis-game/pmcp/issues/5).

## Run approvals, disclosure review and S1–S6 live acceptance — 2026-12-06

**Question.** No written run approval was posted on [#5](https://github.com/gunesis-game/pmcp/issues/5) for the three `live` runs, the new `drill:` and `S2 recovery (recovery runner):` evidence lines had no disclosure review, and S1–S6 live acceptance was pending. The agent explained that a passing run is an observation, not acceptance, and asked the operator to confirm three things: that the operator approved all three runs; that the two new evidence lines may be published; and that S1–S6 are accepted with the known limitations. The operator answered: "Yes, confirm all three".

**Decision (binding).**
1. **Run approvals.** The operator approved, and dispatched, the three `live` runs: [47628901975](https://github.com/gunesis-game/pmcp/actions/runs/47628901975) on `72153ed`, [47631062268](https://github.com/gunesis-game/pmcp/actions/runs/47631062268) on `7f9e684` and [47633031775](https://github.com/gunesis-game/pmcp/actions/runs/47633031775) on `07d9037`. This confirmation is recorded after the runs; it covers only these three. Each later `signin` or `live` run still needs its own approval, on #5 or in chat.
2. **Disclosure review.** The two lines added to the S6 field list, `drill:` and `S2 recovery (recovery runner):` (a fixed result and a bounded session count), are approved for publication. The fixed field list as of `07d9037` is the S6 disclosure review; any further change needs a new review.
3. **S1–S6 live acceptance.** S1–S6 are accepted from genuine provider responses on `main`:
   - S1, S3 (`revoke_user` from the recovery runner, acknowledged 2.146 s after the request), S4 (exact original access token rejected 15.08 s after the request and sustained to r + 120 s), S5 (`invalid_grant`) and non-interference (1 other session, unchanged) from the [second `live` run](phase-86-per-identity-revocation-2026-12-05.md#second-live-run-with-an-operator-session--2026-12-06);
   - S2 from the [first S2 drill run](#first-s2-drill-run--2026-12-06), as [required](#s2-must-run-in-a-live-run--2026-12-06);
   - S6 from the commits' published evidence notes.

**Accepted limitations.** S1–S6 rest on two runs, not one: S2 can occur only after an ambiguous issuance, which a run with a clean issuance cannot also produce. Sessions of one identity cannot be told apart (S1, and S2's cleared session). The S2 ambiguity was induced by the drill; Cloudflare's response was genuine but discarded unused.

**Not changed by this decision.** The Gmail `email` claim on the Managed OAuth assertion is still unobserved while the Worker is gated. Both activation gates stay closed and `PMCP_FREE_TIER_VERIFIED` stays `false`. Stage 5 (close the security gate) and production acceptance ([#7](https://github.com/gunesis-game/pmcp/issues/7)) remain separate steps.
