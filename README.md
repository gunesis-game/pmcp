# PMCP — Content-Addressable Knowledge and Rules MCP Server

PMCP enables AI agents to discover, retrieve, author and reuse focused knowledge grounded in explicit context and accompanied by applicable rules. It exposes exactly five MCP tools (`search_guide`, `search_knowledge`, `get_knowledge`, `write_guide`, `write_knowledge`) and uses Markdown as its public interchange format. More: [architecture](docs/architecture.md).

**Version:** the `version` field in [package.json](package.json) is the sole application version authority.
**Status:** live at `https://pmcp.gunesis.net/mcp` since 2026-12-06, behind Cloudflare Access. Every push to `main` is tested on the release candidate (`pmcp-rc.gunesis.net`); production changes only by promotion. Details: [docs/status.md](docs/status.md).
**Platform:** Cloudflare Workers Free with Cloudflare Access Managed OAuth, and Turso Free. Toolchain pinned to Node.js 26.13.1 and pnpm 12.24.0.

## Before you change anything

PMCP is governed by binding operator directives: no Cloudflare or Turso contact, fixed providers, direct-to-`main` workflow, Free-tier only, no blind retries and production changed only by promotion. Read [docs/directives.md](docs/directives.md) and the [decision register](docs/decisions.md) first. AI agents start at [AGENTS.md](AGENTS.md).

## Documentation

| Read | For |
| --- | --- |
| [docs/README.md](docs/README.md) | Documentation map: where everything is |
| [docs/directives.md](docs/directives.md) | Binding operator directives and engineering rules |
| [docs/decisions.md](docs/decisions.md) | Decisions in force |
| [docs/status.md](docs/status.md) | What is live and where open work is tracked |
| [docs/architecture.md](docs/architecture.md) | Knowledge model, public boundary, implementation, technical decisions |
| [docs/deployment.md](docs/deployment.md) | Configuration, workflows, promotion and rollback |
| [spec/](spec/) | Normative product and security contract |
| [guides/](guides/) | Consumer guides served by the guide tools (application inputs) |
| [docs/records/](docs/records/README.md) | Dated context for the CI/CD decisions |

## Develop and test

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level high
pnpm test
```

`pmcp.ts` is the local Node acceptance host; `worker.ts` is the Cloudflare production entry point. Configuration is described in [docs/deployment.md](docs/deployment.md). Open work is tracked in [GitHub issues](https://github.com/gunesis-game/pmcp/issues).
