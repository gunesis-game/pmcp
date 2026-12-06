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
