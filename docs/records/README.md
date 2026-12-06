# Decision and evidence records

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Status](../status.md)

**Purpose:** dated context for decisions still in force: what the operator was asked, what was decided, and what a run showed. The [decision register](../decisions.md) states each decision; read a record only when you need its context.

Records from before the canonical CI/CD (Phases 66 to 89, the Phase 86 workflow, the Cloudflare setup of 2026-11-30, storage and runtime acceptance) were deleted on 2026-12-06. They remain in the [record archive](https://github.com/gunesis-game/pmcp/tree/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records) at the commit before the cleanup.

| File | Covers |
| --- | --- |
| [Canonical CI/CD pipelines (2026-12-06)](cicd-pipelines-2026-12-06.md) | Approval of #24, the GitHub secrets, temporary and permanent Cloudflare settings, the master token, the Cloudflare clean slate, and build steps 1 to 4 |
| [Cloudflare configuration snapshot (2026-12-06)](cloudflare-snapshot-2026-12-06.md) | The Cloudflare configuration before the clean slate, from which `cicd/cloudflare.json` was written |
| [Canonical CI/CD pipelines, steps 5 to 7 (2026-12-06)](cicd-pipelines-steps-5-7-2026-12-06.md) | `e2e-oauth2` design and acceptance, promotion and rollback, production going live, retirement |

## Rules

- Add an entry when a decision needs context the register cannot hold, or when a live run is the evidence for something. Date the heading (`## Title — YYYY-MM-DD`); issues link to these anchors.
- Do not rewrite an entry to change what it says happened; add a dated correction. Delete an entry or a file when it no longer explains anything in force, and repoint its inbound links to the archive.
- Keep each file under about 40 KB; start a new `<topic>-<period>.md` file and add it to this table.
- Open follow-up work goes into a GitHub issue, not into a record.
