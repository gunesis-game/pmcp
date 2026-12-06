# Guide for AI agents working on PMCP

This file tells an AI agent where to look and how to start a session. It adds no rules of its own: the binding rules are in [docs/directives.md](docs/directives.md) and [docs/decisions.md](docs/decisions.md).

## Always

1. **Use the GitHub tooling specified for your agent.** ChatGPT Codex may use local Git, the GitHub CLI, and the GitHub API for repository work without GitHub MCP. Claude uses the GitHub CLI. Other agents use GitHub MCP — issues, file changes, commits and CI checks. Open work lives only in GitHub issues; the docs list issue numbers, not their content. If your GitHub tool is unavailable or failing, stop and report the failing call; do not work from documentation alone. Binding rule: [engineering rules](docs/directives.md#engineering-rules).
2. Read [docs/directives.md](docs/directives.md) before any change. It is binding: provider non-contact, fixed Cloudflare/Turso providers, direct-to-`main` commits, dependency and CI policy, production readiness rules.
3. Read [docs/decisions.md](docs/decisions.md) before security, provider, deployment, acceptance or product-policy work. Follow its links to the verbatim record when you need exact wording; the record is authoritative.
4. Check [docs/status.md](docs/status.md) and read the GitHub issues it links, through your GitHub tool, before proposing work, so you do not repeat accepted or exhausted investigations.
5. Follow the [path to production](docs/status.md#path-to-production): work the current stage's issue; do not start a stage before the previous one has passed.

Identity: author and commit as yourself, never with the operator's name or email; push and edit issues through the connected `gunesis-game-owner` account your GitHub integration uses, which is approved ([rule](docs/directives.md#ai-agent-commit-identity)).

Never: contact Cloudflare or Turso, perform live OAuth or provider operations without explicit authorization, change `PMCP_FREE_TIER_VERIFIED` or the activation gates outside the approved [#24](https://github.com/gunesis-game/pmcp/issues/24) build steps, or weaken an acceptance requirement.

## Claude: session start checklist

Run these checks at the start of every session, before the first GitHub call or file change, including read-only questions. Report any failed check to the operator before doing other work.

1. **Read the rules first.** Read [docs/directives.md](docs/directives.md) before anything else, even for a status question: it decides which tools you may use.
2. **Check gh.** Run `gh auth status`. The expected login is `gunesis-game-owner` (keyring) with `repo` and `workflow` scopes.
   - **Override environment overrides.** If an environment variable (such as `GITHUB_TOKEN`, `GH_TOKEN` or `GH_ENTERPRISE_TOKEN`) replaces gh's own keyring login, clear it in every command you run: Git Bash `env -u GITHUB_TOKEN -u GH_TOKEN gh …`, or PowerShell `Remove-Item Env:GITHUB_TOKEN, Env:GH_TOKEN -ErrorAction SilentlyContinue` earlier in the same command. Shell state does not carry between commands, so repeat it every time. Then rerun `gh auth status` and confirm the active account is `gunesis-game-owner`. Do not stop or ask the operator for this.
   - If gh has no valid keyring login at all, stop and ask the operator to run `gh auth login -h github.com`.
   - Never fall back to GitHub MCP, web pages or documentation when gh fails. Claude uses the GitHub CLI. ChatGPT Codex has its own tooling exemption ([rule](docs/directives.md#engineering-rules)).
3. **Sync `main`.** Run `git fetch origin` and `git status -sb`. If the checkout is behind, run `git pull --ff-only` before reading docs or code: a stale checkout gives stale status and decisions. Work only on `main`.
4. **Read open work** with `gh issue list -R gunesis-game/pmcp`, then [docs/status.md](docs/status.md) and the issues for the area you will touch.
5. **Check the toolchain.** The full suite needs Node 26.13.1 and pnpm 12.24.0 with dependencies installed ([architecture](docs/architecture.md)). Check `node --version` and whether `node_modules` exists. Tests are split into `tests/unit/` and `tests/integration/`.
   - If either is missing, tell the operator the full suite cannot run locally. Run only test files that work on the available Node (`node --test tests/unit/<file>.test.mjs`), and treat CI as the authoritative result.
   - Do not install toolchains or change pnpm settings (for example `minimumReleaseAge`) to work around this.
   - Never report the full suite as passing from a partial local run.
6. **Know the shell.** The operator's machine is Windows: Git Bash and Windows PowerShell 5.1. Python is not installed; write helper scripts in Node, outside the repository.
7. **After every push**, read the CI result for the exact commit with `gh run list -R gunesis-game/pmcp --workflow ci.yml`. Application changes also get a version-bot commit (`chore: increment application patch version`): pull it before the next change.
8. **Check doc anchors.** GitHub heading anchors drop en and em dashes, so `S1–S3` becomes `s1s3` and ` — ` becomes `--`. Check every anchor you link.

## Find the right document

| You are working on | Read |
| --- | --- |
| Tool behaviour, Markdown grammar, references, mutations | [spec/canonical-markdown.md](spec/canonical-markdown.md) |
| Response or error format | [spec/public-responses.md](spec/public-responses.md) |
| Request validation | [spec/request-validation.md](spec/request-validation.md) |
| Authentication, rate limits, deadlines, provider boundaries | [spec/security.md](spec/security.md) |
| Code layout, knowledge model, budgets, toolchain, libraries | [docs/architecture.md](docs/architecture.md) |
| Configuration, local host, Cloudflare deployment pipeline | [docs/deployment.md](docs/deployment.md) |
| OAuth revocation acceptance (Phase 86, active) | [docs/records/phase-86-89-oauth-revocation.md](docs/records/phase-86-89-oauth-revocation.md), issue #5, live workflow #20, operator decisions #21 |
| Workflows, CI stages, caching, evidence notes | [docs/deployment.md — workflows](docs/deployment.md#workflows) |
| Why something was decided | [docs/decisions.md](docs/decisions.md) → [docs/records/](docs/records/README.md) |

Do not read `docs/records/` end to end; these files are large and historical. Do not read [spec/operational-contract.md](spec/operational-contract.md): it is a redirect index for old links.

## When you change documentation

Follow the [editing rules](docs/README.md#editing-rules): one home per fact, documents under about 40 KB, records append-only, open questions as GitHub issues, and documentation-only paths kept in sync with CI and Workers Builds exclusions ([list](docs/README.md#documentation-only-paths)).

`guides/`, `schemas/` and `spec/*.json` are application inputs. Changing them triggers CI, a Worker build and a version increment.
