# CI workflow structure records (2026-12-05 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Continues [phase-86-89-oauth-revocation.md](phase-86-89-oauth-revocation.md), which reached the size limit.

## Workflow structure decision — 2026-12-05

Operator direction, verbatim:

> now the git workflows as it is currently is very confusing, the order I would expect git workflows to run in is build -> unit tests -> unit integration tests -> end to end integration tests (these might be manually trigger or automatic depending). Also the name of the workflow I want to be properly named and must make sense in the greater scheme of things, meaning I want organized and well placed workflows, also optimized we don't want GitHub Actions exhausted we must cache where necessary

The operator approved the proposed layout, verbatim: "I approve, also align documentation and GitHub issues with this, make sure documentation navigation with AI is still good enough to not cause context bloat or overload AI, in all cases not just docs, we must consolidate, remove duplication reviise etc. you get the idea".

Decision:

- **Stages.** One push and pull request workflow, `CI` (`.github/workflows/ci.yml`), runs Build → Unit tests → Integration tests (Linux and Windows in parallel) → Record evidence and version. Each stage starts only after the previous one passes. End-to-end tests are separate manual workflows that refuse a commit without a passing CI evidence note.
- **Names.** Workflows are grouped by prefix: `CI`, `E2E · …` and `Maintenance · …`.

  | Former workflow | Former file | New workflow | New file |
  | --- | --- | --- | --- |
  | PMCP CI | `pmcp-ci.yml` | CI | `ci.yml` |
  | PMCP Phase 86 manual acceptance | `pmcp-phase86-live.yml` | E2E · Cloudflare OAuth revocation | `e2e-cloudflare-oauth.yml` |
  | PMCP live Turso acceptance | `pmcp-live-turso-acceptance.yml` | E2E · Turso live acceptance | `e2e-turso.yml` |
  | PMCP dependency update | `pmcp-dependency-update.yml` | Maintenance · Dependency lockfile update | `maintenance-dependency-lockfile.yml` |
  | cleanup git workflow history | `cleanup-git-workflow-history.yml` | Maintenance · Workflow history cleanup | `maintenance-workflow-history.yml` |

- **Tests.** Test files are split into `tests/unit/` (in-process, no child process, socket or git repository) and `tests/integration/` (child processes, local sockets, temporary git repositories). Worker runtime fixtures and their Wrangler configurations moved to `tests/fixtures/worker/`. `pnpm test` runs both; `pnpm test:unit` and `pnpm test:integration` run one stage.
- **Caching and consolidation.** A local composite action, `.github/actions/setup-toolchain`, replaces the three copies of the Node.js and pnpm installation. It caches the downloaded toolchain archives and, for frozen installs, the pnpm store keyed by the lockfile hash. Every archive is checksum-verified on every run, and pnpm verifies package integrity against the lockfile. The dependency lockfile workflow uses no package store cache. Superseded pull request CI runs are cancelled; `main` runs always complete.
- **Evidence.** The CI evidence note format is defined once, in `scripts/ci/evidence-note.mjs`, which both writes and checks it. The format is now `PMCP CI evidence v2` with `workflow: CI` and a `passed stages` line. Notes recorded before this change (v1) do not qualify an end-to-end run; a commit needs a v2 note from the new CI.
- **Upload guard.** `scripts/worker-upload-guard.mjs` now identifies the CI workflow by its file, `ci.yml`, and reads its numeric id from GitHub, instead of a fixed id.
- **Unchanged.** CI stays synthetic-only. End-to-end workflows stay manual, main-only and separately authorized per run. The four-run retention rule, the lockfile workflow's audit and commit rules, the version increment rules, the documentation-only paths and `PMCP_REPO_WRITE_TOKEN` exposure (commit and evidence steps only) are unchanged in substance. The Turso end-to-end workflow no longer repeats the dependency audit and test suite; it requires the CI evidence note for the exact commit instead.

## Empty audited commit CI dispatch — 2026-12-05

Finding: the first run of the new layout (commit `5be7650`) changed `package.json`, so its version step stopped, as designed, until the dependency audit. The lockfile workflow passed and pushed audited commit `85b2b6f`. The lockfile was unchanged, so that commit was empty, and GitHub did not start CI for it: a workflow with a `paths-ignore` filter does not run for a push that changes no files. The directive "an empty audited commit triggers normal CI" was therefore not true in practice. `main` was left without CI, an evidence note or a version increment; the upload guard refused it, so the live Worker was unaffected.

Operator decision, verbatim: "Yes, Option A". Option A as proposed: after pushing its audited commit, the lockfile workflow starts CI for that commit itself, and the upload guard and the version step also accept that triggered run.

Decision:

- The lockfile workflow records whether its audited commit is empty. If it is, a separate job, `start-ci`, with only `actions: write` and the workflow's own `github.token`, dispatches `ci.yml` on `main`. It runs no repository code.
- CI treats a `workflow_dispatch` run on `main` like a push: it records the evidence note and commits the version increment. The version logic is unchanged and only increments when an application change or audited dependency change is pending.
- The upload guard accepts a successful `ci.yml` run for the exact current `main` commit started by `push` or `workflow_dispatch`, and still rejects every other event.
- The directive text on empty audited commits and on `actions: write` is amended accordingly.
