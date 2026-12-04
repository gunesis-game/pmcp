# Deployment and runtime configuration

> [Docs map](README.md) · [Directives](directives.md) · [Decisions](decisions.md) · [Status](status.md) · [Architecture](architecture.md) · **Deployment** · [Records](records/README.md)

**Purpose:** how PMCP runs locally and on Cloudflare, and which configuration it requires. Production activation is prohibited until the gates in [decisions.md](decisions.md#production-activation) are met; the controlled promotion and rollback procedure is maintained in [#7](https://github.com/gunesis-game/pmcp/issues/7).

## Deployment

Cloudflare Workers Free is the deployment target. Cloudflare-native OAuth is the approved authorization direction; evaluate Access Managed OAuth first under the mandatory policy above. The existing Node executable and loopback listener remain a local acceptance host, not the Cloudflare production runtime. WorkerApplication prepares the portable composition. Cloudflare runtime and scoped live identity/MCP connection acceptance are recorded; production knowledge operations remain disabled. The following listener configuration describes the local Node acceptance host, not the Cloudflare production ingress.

The listener binds IPv4 loopback only, behind a trusted HTTPS reverse proxy preserving the configured public Host header. Forwarded identity headers are ignored; all proxy traffic shares the socket peer ingress quota.

Required environment configuration:

- PMCP_RESOURCE_URL (HTTPS, /mcp)
- PMCP_OAUTH_ISSUER, PMCP_OAUTH_JWKS_URL
- PMCP_OAUTH_INTROSPECTION_URL, PMCP_OAUTH_INTROSPECTION_CLIENT_ID, PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET
- TURSO_DATABASE_URL, TURSO_AUTH_TOKEN (database-scoped read-write JWT), TURSO_READ_ONLY_AUTH_TOKEN (distinct database-scoped read-only JWT)
- PMCP_PORT (explicit loopback port, 1–65535), PMCP_FREE_TIER_VERIFIED=true (only after applicable acceptance requirements are satisfied and separate explicit production activation authorization is granted)

- Required explicit process-lifetime application allowances: PMCP_DB_MAX_TRANSACTIONS, PMCP_DB_MAX_STATEMENTS, PMCP_DB_MAX_RETURNED_ROWS, PMCP_DB_MAX_AFFECTED_ROWS, PMCP_DB_MAX_ACCOUNTED_BYTES (positive decimal integers; allocate from verified remaining capacity with headroom). No production default allocation.
- Optional PMCP_ALLOWED_ORIGINS (comma-separated HTTPS origins)

Start with `node pmcp.ts` only after configuring every required variable and completing the external deployment checks. The existing Free-tier flag is an operator attestation, not automatic billing enforcement. Keep it false until all applicable acceptance requirements and separate explicit activation authorization are satisfied. Phase 75 accepts bounded residual financial risk; it does not authorize charges.

Use one dedicated remote Turso database named pmcp. No local security databases or writable data directory are required. Never log or commit credentials. Preserve verified Free subscriptions, existing allocations and safeguards under the binding financial amendment. No provisioning or paid changes without explicit approval.

## Cloudflare production authentication

The production Worker's authentication configuration (`PMCP_ACCESS_ISSUER`, `PMCP_ACCESS_AUDIENCE`, `PMCP_READ_PRINCIPALS`, `PMCP_WRITE_PRINCIPALS`) is specified in [spec/security.md — Cloudflare production authentication integration](../spec/security.md#cloudflare-production-authentication-integration). The committed production configuration is `wrangler.json`, guarded by `tests/production-config.test.mjs`.

## Deployment pipeline

- GitHub CI (`.github/workflows/pmcp-ci.yml`) validates, tests and dry-runs only. Deployment uploads are owned by the Cloudflare Workers Builds Git integration ([watch-path policy](records/cloudflare-access-acceptance-2026-12-02.md#deployment-watch-path-policy--2026-12-02)).
- Documentation-only paths are excluded from CI, version increments and Workers Builds; see [docs map — documentation-only paths](README.md#documentation-only-paths).
- Production configuration history: [Production Worker configuration](records/cloudflare-setup-2026-11-30-to-12-01.md#production-worker-configuration--initial-fail-closed-deployment), [runtime secret delivery](records/cloudflare-setup-2026-11-30-to-12-01.md#runtime-secret-delivery--completed-2026-12-01), [observability (Candidate D)](records/observability-phases-79-84.md#phase-84-operator-authorized-candidate-d-implementation--2026-12-02).

## Historical setup evidence

The Cloudflare Free account verification and Managed OAuth integration prerequisite (2026-11-30) are recorded in [records/cloudflare-setup-2026-11-30-to-12-01.md](records/cloudflare-setup-2026-11-30-to-12-01.md). They are historical evidence, not current deployment status.
