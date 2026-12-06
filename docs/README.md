# PMCP documentation map

**Purpose:** find the one document you need. Every document has a single purpose; do not read everything.

## Reading order (people and AI agents)

1. [Project README](../README.md) — what PMCP is and its status in brief.
2. [directives.md](directives.md) — binding operator directives and engineering rules. **Mandatory before any change.**
3. [decisions.md](decisions.md) — decisions in force (security gates, risk amendments, product policy). **Mandatory before security, provider, deployment or acceptance work.**
4. [status.md](status.md) — what is live now and which GitHub issue tracks each open item.
5. Then only the document for your task, from the table below.

## Where to find what

| Task or question | Read |
| --- | --- |
| Knowledge names, Markdown grammar, references, reuse and mutation semantics | [spec/canonical-markdown.md](../spec/canonical-markdown.md) |
| Result formats, errors, HTTP/MCP transport mapping | [spec/public-responses.md](../spec/public-responses.md) |
| Server-side request validation | [spec/request-validation.md](../spec/request-validation.md), [internal schema](../spec/request-validation.schema.json) |
| Security contract: OAuth, rate limits, deadlines, Cloudflare and Turso boundaries | [spec/security.md](../spec/security.md) |
| Public tool schemas and the default rule schema | [schemas/](../schemas/) |
| Consumer guides returned by `search_guide` / `write_guide` | [guides/](../guides/) — **application inputs**: bundled byte-exact, a change here is an application change |
| Knowledge model, public boundary, implementation map, budgets, toolchain, SDK and parser decisions | [architecture.md](architecture.md) |
| Local host, configuration variables, workflows, release candidate, promotion and rollback | [deployment.md](deployment.md) |
| Why something was decided | [decisions.md](decisions.md), then [records/](records/README.md) or the [record archive](https://github.com/gunesis-game/pmcp/tree/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records) |
| Contract acceptance cases and tests | [tests/fixtures/contract-cases.md](../tests/fixtures/contract-cases.md), [tests/](../tests/) |

## Document classes

| Class | Location | Change rule |
| --- | --- | --- |
| Normative product and security contract | `spec/*.md`, `spec/*.json`, `schemas/` | Contract change; security changes need explicit operator approval. JSON schemas are application inputs. |
| Application documents | `guides/` | Application input: triggers CI, builds and a version increment. |
| Binding governance | `docs/directives.md`, `docs/decisions.md` | Change only to record an explicit operator decision. |
| Living overview | `README.md`, `docs/status.md`, `docs/architecture.md`, `docs/deployment.md` | Keep current and short; link instead of copying. |
| Records | `docs/records/` | Dated context for decisions still in force; deleted when no longer useful (Git keeps them). |

## Editing rules

- **One home per fact.** Write a rule or decision once and link to it; never paste it into a second document.
- **Size.** Keep a document under about 40 KB. Split by purpose and cross-link with relative links; add the new file to this map.
- **Open items become issues.** Any open question, defect, TODO or "remains unverified" item that needs work gets a GitHub issue; documents link the issue.
- **Records** follow [records/README.md](records/README.md#rules).
- **Links.** Use relative links between documents and keep heading text stable: issues link to heading anchors. Link deleted documents through the archive commit, never by a relative path.
- **No history in living documents.** Status, deployment, architecture and the specs describe the current state. What changed and when belongs in the commit message, the issue, or a record.
- **AI agents:** the entry point is [AGENTS.md](../AGENTS.md).

## Documentation-only paths

These paths are documentation only. They must not trigger GitHub CI or an application version increment. When adding a top-level documentation path, update both lists in the same change:

- `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/**`
- `spec/canonical-markdown.md`, `spec/public-responses.md`, `spec/request-validation.md`, `spec/security.md`

1. `paths-ignore` in [.github/workflows/ci.yml](../.github/workflows/ci.yml) (one list, shared by push and pull_request).
2. The documentation pathspec exclusions in [scripts/ci/commit-version.sh](../scripts/ci/commit-version.sh).

`guides/`, `schemas/` and `spec/*.json` are application inputs and must never be excluded.
