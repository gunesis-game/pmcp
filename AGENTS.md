# Guide for AI agents working on PMCP

This file tells an AI agent where to look. It adds no rules of its own: the binding rules are in [docs/directives.md](docs/directives.md) and [docs/decisions.md](docs/decisions.md).

## Always

1. **Use GitHub MCP for all repository work — Claude uses the gh CLI instead** — issues, file changes, commits and CI checks. Open work lives only in GitHub issues; the docs list issue numbers, not their content. If your GitHub tool is unavailable or failing, stop and report the failing call; do not work from documentation alone. Binding rule: [engineering rules](docs/directives.md#engineering-rules).
2. Read [docs/directives.md](docs/directives.md) before any change. It is binding: provider non-contact, fixed Cloudflare/Turso providers, direct-to-`main` commits, dependency and CI policy, production readiness rules.
3. Read [docs/decisions.md](docs/decisions.md) before security, provider, deployment, acceptance or product-policy work. Follow its links to the verbatim record when you need exact wording; the record is authoritative.
4. Check [docs/status.md](docs/status.md) and read the GitHub issues it links, through your GitHub tool, before proposing work, so you do not repeat accepted or exhausted investigations.
5. Follow the [path to production](docs/status.md#path-to-production): work the current stage's issue; do not start a stage before the previous one has passed.

Identity: author and commit as yourself, never with the operator's name or email; push and edit issues through the connected `gunesis-game-owner` account your GitHub integration uses, which is approved ([rule](docs/directives.md#ai-agent-commit-identity)).

Never: contact Cloudflare or Turso, perform live OAuth or provider operations without explicit authorization, change `PMCP_FREE_TIER_VERIFIED` or the activation gates, or weaken an acceptance requirement.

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
| Why something was decided | [docs/decisions.md](docs/decisions.md) → [docs/records/](docs/records/README.md) |

Do not read `docs/records/` end to end; these files are large and historical. Do not read [spec/operational-contract.md](spec/operational-contract.md): it is a redirect index for old links.

## When you change documentation

Follow the [editing rules](docs/README.md#editing-rules): one home per fact, documents under about 40 KB, records append-only, open questions as GitHub issues, and documentation-only paths kept in sync with CI and Workers Builds exclusions ([list](docs/README.md#documentation-only-paths)).

`guides/`, `schemas/` and `spec/*.json` are application inputs. Changing them triggers CI, a Worker build and a version increment.
