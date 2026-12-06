# Canonical CI/CD pipelines (2026-12-06 onward)

> [Docs map](../README.md) · [Decision register](../decisions.md) · [Records index](README.md)

Append-only. Records the move to one canonical CI/CD setup of reusable GitHub workflows with separate release candidate and production deployments, specified in [#24](https://github.com/gunesis-game/pmcp/issues/24), and the build of each step.

## Canonical CI/CD approval — 2026-12-06

**Context.** After S1–S6 were [accepted](https://github.com/gunesis-game/pmcp/blob/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records/phase-86-live-runs-2026-12-06.md#run-approvals-disclosure-review-and-s1s6-live-acceptance--2026-12-06), the operator asked to "take a step back and re-align all the documentation and GitHub issues with a big change in our workflows". The operator said a release candidate that is deployed to Cloudflare and then promoted to production by decision "is most confusing". The goal: "a stable coherent and canonical CI/CD (continues integration & delivery) component git workflow that is pluggable into bigger workflows". The agent and the operator refined the design in chat. The agent wrote it into [#24](https://github.com/gunesis-game/pmcp/issues/24), and the operator answered: "Approve #24".

**Operator answers during refinement (verbatim excerpts).**
- Process: "nothing gets done outside some kind of git workflow that involves CI/CD".
- Cloudflare link: "Cloudflare account will no longer link with the GitHub directly, GitHub workflows will use the Cloudflare API".
- Tokens: "There should be ONE Account wide strong API token setup that can manage everything in Cloudflare". On the per-run tokens: "When an OAuth workflow starts it should setup all the other tokens (short expire) that only lives for the duration of the workflow".
- Builds: Cloudflare builds "aren't really builds anymore, so yes in this case it is only deploys".
- Approval: "The tests E2E is the review therefor they need to be good, tests essentially becomes approval if they pass".
- On/off switch: "we need to start testing PMCP E2E in candidate releases (non-production), so we cant have this concept anymore".
- Promotion: "the workflow is manually trigger by an operator, but the workflow must only be triggerable if the release candidate (non-product) tests provided all the evidence annd approval". On the evidence: "the evidence should be system mechanical and deterministic".
- Database: "We can make a separate release candidate database in Turso, tests no longer make their own fake database they use the live release candidate Turso database".
- Bot Fight Mode: "Bot Fight will stay turned on and off during E2E tests".
- Connector: "The Cloudflare MCP you are using stays".
- Release candidate hostname: `pmcp-rc.gunesis.net`. On the old OAuth workflow: "OAuth workflow does NOT stay".

**Decision (binding).** [#24](https://github.com/gunesis-game/pmcp/issues/24) as approved is the specification. In summary:
1. **Workflows only.** Every change to code, Cloudflare, Turso or tokens runs through a Git workflow. There is one bootstrap exception: the operator creates the Cloudflare and Turso master tokens and stores them in GitHub. Until a workflow takes a task over, the agent may set things up through the Cloudflare connector, with the operator's yes in chat for each change.
2. **Two separate deployments.** The release candidate is Worker `pmcp-rc` on `pmcp-rc.gunesis.net`, with its own Access application with Managed OAuth, Allow policy and callbacks, and its own Turso database. Production is Worker `pmcp` on `pmcp.gunesis.net` with the existing Turso database. Both use the same Gmail allow-list. Only Workers Free, Access Free and Turso Free are used.
3. **Build in GitHub, deploy through the API.** GitHub builds once, and Cloudflare receives only deploys through its API. Production gets the exact bundle the release candidate tested. Workers Builds and the Cloudflare–GitHub link are removed.
4. **Tests are the approval.** Every push to `main` runs the release-candidate pipeline with no review: build and unit tests, reset of the release candidate database, deploy, integration tests and `e2e-turso` against that database, and `e2e-oauth2`. `e2e-oauth2` covers the whole OAuth2 flow: discovery, registration, email PIN sign-in, consent, exchange, the Gmail `email` claim, real MCP calls, refresh, revocation and rejection (S1–S6) and sanitized evidence. These runs need no per-run approval; this replaces D5's per-run approval.
5. **Promotion is the production gate.** The operator dispatches promotion by hand. Its first job checks mechanically that the commit has complete release-candidate evidence and fails otherwise. The operator does not inspect evidence. The first successful promotion is production going live. `PMCP_FREE_TIER_VERIFIED` and the activation gates are removed, and production activation by separate authorization is replaced by promotion.
6. **Tokens.** There is one account-wide Cloudflare master token and one Turso platform token. Each run mints narrow tokens per job, which expire at the job's hard timeout plus a margin. A final `always()` job deletes them, and a scheduled sweeper deletes leftovers. This replaces D3, the separate Phase 86 preflight, recovery and zone tokens, and the long-lived Turso tokens. The Gmail address and app password stay.
7. **Unit tests only use in-memory SQLite.** Integration and E2E tests use the live release candidate database, never production.
8. **Caching** covers the pnpm store, the toolchain, Chrome and its driver, the bundle per commit and evidence per commit.
9. **`e2e-cloudflare-oauth.yml` does not stay.** It and `diagnose-phase86-recovery.yml` are deleted when `e2e-oauth2` lands.

**Accepted risks.**
- **Master tokens.** The release-candidate pipeline reads the master tokens on every push without review, so anyone who can push to `main`, AI agents included, effectively controls the Cloudflare and Turso accounts.
- **Bot Fight Mode.** Bot Fight Mode is zone-wide, so production's protection is briefly off during each E2E sign-in.
- **Turso quota.** The Turso Free quota is per account, so release-candidate tests share production's monthly quota. The pipeline keeps test data small and stops before the limit.

**Transition.** Each amended rule stays in force until the #24 build step that replaces it lands, recorded here. Until then, the existing setup keeps working: the production Worker stays fail-closed with `PMCP_FREE_TIER_VERIFIED=false`, Workers Builds stays linked, and the Phase 86 tokens stay valid. S1–S6 acceptance stands, and `e2e-oauth2` must reproduce it on every release candidate. Provider non-contact, the Cloudflare and Turso Free-only constraint (no paid resources), Gmail-only identities and every acceptance requirement are unchanged.

**Build order.**
1. Operator bootstrap of the two master tokens.
2. `cloudflare-config` and the release candidate's Cloudflare setup.
3. `build` and `deploy` with the release-candidate pipeline, then the Workers Builds link removed.
4. The release candidate database, with integration tests and `e2e-turso` against it.
5. `tokens` and `e2e-oauth2`, with the switch removed and the old OAuth workflows deleted.
6. Promote, rollback and the production smoke check.
7. Retirement of the old secrets, workflows and docs.

## GitHub secrets reduced to five — 2026-12-06

**Context.** Before step 1, the operator set the complete list of GitHub Actions secrets and variables: "so for ALL the GitHub actions secrets and environment variables there is only going to be: CLOUDFLARE_MASTER_TOKEN (pmcp-cicd-master), PMCP_REPO_WRITE_TOKEN (GitHub refined token), TURSO_AUTH_TOKEN, TURSO_READ_ONLY_AUTH_TOKEN. EVERYTHING else goes away". The agent pointed out that without the Gmail app password no workflow can read the email PIN, so `e2e-oauth2` could not sign in and release candidates would not test S1–S6 or the Gmail `email` claim. The operator answered: "Keep app password".

**Decision (binding; amends the [#24 approval](#canonical-cicd-approval--2026-12-06), point 6).**
1. **The only GitHub secrets** are `CLOUDFLARE_MASTER_TOKEN`, `PMCP_REPO_WRITE_TOKEN`, `TURSO_AUTH_TOKEN`, `TURSO_READ_ONLY_AUTH_TOKEN` and `PMCP_GMAIL_APP_PASSWORD`. There are no GitHub variables. Everything else is removed at step 7: `PMCP_GMAIL_ADDRESS`, the three `PMCP_PHASE86_*` tokens, the `phase86-live` environment, and the variables `PMCP_ACCESS_AUDIENCE`, `PMCP_ACCESS_ISSUER` and `TURSO_DATABASE_URL`. Their non-secret values (the Gmail address, Access audience and issuer, database URLs, account, zone, hostnames) move into the repo config file.
2. **No Turso platform token.** The two Turso tokens stay long-lived and are not minted per run. To reach both databases they become group tokens for the group holding production and the release candidate database. The operator creates the release candidate database once, by hand, as part of step 1; the pipeline empties it between runs with SQL instead of recreating it.
3. **Cloudflare is unchanged:** per-run tokens are minted from the master token, expire at the job timeout plus a margin, and are deleted by the `always()` job and the sweeper.

**Accepted consequences.** A Turso group token can also write to production, so tests are kept off the production database by the config file, not by the token's scope. Turso tokens do not expire per run: a leaked Turso token stays valid until the operator rotates it. The Gmail address becomes visible in the public repository.

## Test Gmail address in the policy only during E2E — 2026-12-06

**Context.** The agent noted that the repository is public, so the Gmail address in the config file would be published, and asked whether that is acceptable. The operator answered: "we also don't need the phase86-live environment in GitHub actions, it can just go straight onto where all the others live. When the E2E integration tests run CloudFlare policy can be configured to to add the test Gmail box to the list, if the workflow fails or terminates unexpectedly like the tokens we remove the Gmail address from the policy. This way having the email address in the config should be fine as it can't be used unless the E2E tests are running".

**Decision (binding).**
1. **No GitHub environments.** `PMCP_GMAIL_APP_PASSWORD` is a repository secret like the other four. The `phase86-live` environment is deleted with the old OAuth workflows at step 5.
2. **The test address is admitted only while E2E runs.** The test Gmail address is in the public config file but in no Access Allow policy at rest. `e2e-oauth2` adds it to the release candidate's Allow policy before sign-in. A final `always()` job removes it and revokes the test identity's Access sessions, because removing an address from a policy does not end sessions already issued. If cleanup never runs, the token sweeper does the same for any run that is no longer active. Production's policy never contains the test address; E2E never signs in to production.
3. The operator accepts the published address on this basis.

**Residual window.** If a run dies without cleanup, the address stays admitted to the release candidate until the next sweeper run, unlike the per-run tokens, which also expire by themselves. The sweeper's schedule bounds that window. Signing in still needs the PIN from the test inbox, which only the app password can read.

## Permanent and temporary Cloudflare configuration — 2026-12-06

**Context.** After the [test address decision](#test-gmail-address-in-the-policy-only-during-e2e--2026-12-06), the operator generalized it: "this needs to be a common pattern, unless the CloudFlare config is meant to be permanent, then it stays, if CloudFlare config is temporarily like what is needed for RC testing it is always meant to always be around for the duration of the tests that are running".

**Decision (binding).** Every Cloudflare setting is either permanent or temporary, and the config file says which.
1. **Permanent** settings (Workers, hostnames, Access applications, Managed OAuth, the Allow policies' standing members, zone settings at rest) are applied by `cloudflare-config` and stay.
2. **Temporary** settings exist only for the duration of the run that needs them. A run applies them when its tests start, and a final `always()` job restores the permanent state, whether the run passed, failed or was cancelled. If that job never runs, the sweeper restores the permanent state once no run holds the setting. Known temporary settings: the test Gmail address in the release candidate's Allow policy (with the test identity's sessions revoked on removal), Bot Fight Mode off for E2E sign-in, and the per-run tokens (which also expire).
3. **No temporary setting is declared without its restore.** Adding one to the config file means adding its apply, its restore and the sweeper's check.

This replaces the one-off rule in the previous entry; that entry stands as the first instance.

## Cloudflare master token created — 2026-12-06

**Context.** The operator asked the agent to create the master token through the Cloudflare connector: "use the CloudFlare MCP to make pmcp-cicd-master(CLOUDFLARE_MASTER_TOKEN) I don't know all the access this token needs, make the token not to expire." The connector first lacked Account API Tokens permission; the operator reconnected it with full access.

**Done.** Account-owned token `pmcp-cicd-master` (id `b214b01cf3dfe4c0bc989264132deefb`), active, no expiry. The creating call discarded the token value before returning, so the value never reached the agent or the chat. The operator obtains a value by rolling the token in the dashboard and stores it as `CLOUDFLARE_MASTER_TOKEN`.

**Permissions** (Read and Revoke groups are included so per-run tokens can be minted with only those):
- Account: Account API Tokens Write and Read; Workers Scripts Write and Read; Workers Tail Read; Access: Apps and Policies Write, Read and Revoke; Access: Organizations, Identity Providers, and Groups Write, Read and Revoke; Access: Users Write and Read; Access: Audit Logs Read; Account Settings Read.
- Zone `gunesis.net`: Zone Read; Zone Settings Write and Read; DNS Write and Read; Workers Routes Write and Read; Bot Management Write and Read.

**Accepted.** The token never expires, so it stays valid until the operator rolls or deletes it.

## Step 1 bootstrap complete — 2026-12-06

**Done.** The five repository secrets exist (names checked with `gh secret list`; values never seen by the agent):
- `CLOUDFLARE_MASTER_TOKEN`, stored 11:27:47 UTC after the operator rolled `pmcp-cicd-master` at 11:27:36 UTC; the token is active, has no expiry and was not yet used;
- `PMCP_GMAIL_APP_PASSWORD`, stored 11:17:43 UTC;
- `TURSO_AUTH_TOKEN` (read and write) and `TURSO_READ_ONLY_AUTH_TOKEN` (read only), group tokens for the Turso group `default`, stored 11:35 UTC; created by the operator in the Turso dashboard;
- `PMCP_REPO_WRITE_TOKEN`, unchanged.

The operator confirmed that the release candidate database `pmcp-rc` exists in the `default` group ("Yes, it exists"). The old variables, the `phase86-live` environment and its secrets stay until the steps that retire them.

**Not yet shown.** That the stored master token value works: the first step 2 workflow verifies it.

## Cloudflare clean slate — 2026-12-06

**Context.** After the [configuration snapshot](cloudflare-snapshot-2026-12-06.md#snapshot--2026-12-06) was recorded, the operator directed the cleanup: "continue with the rest of the cleanup remember pmcp worker get trashed as well as part of this cleanup, when we build the git workflows later it will come back". The operator had already deleted, in the dashboard, every other API token except `pmcp-cicd-master` and the Workers Builds tokens, including `pmcp-phase86-recovery` and the user-owned Phase 86 preflight and zone tokens.

**Deleted by the agent through the Cloudflare connector:** the Workers Builds trigger for `pmcp` (its build configuration went with it), the GitHub repository connection, the `pmcp build token`, the Access application "PMCP" (with every OAuth client, grant and session it issued), the Allow policy "PMCP Access", the MCP server `pmcp`, the custom domain `pmcp.gunesis.net` (its DNS record went with it) and the Worker `pmcp` with its versions and secrets.

**Verified after the cleanup (read-only):** Workers: only `pulsyflux-queue`, on `gunesis.net`; DNS: only the apex record of `pulsyflux-queue`; no Access applications, policies or MCP servers; identity providers One-time PIN and Cloudflare kept; the Access organization kept; account tokens: only `pmcp-cicd-master`; Workers Builds tokens: only `pulsyflux-queue build token`; Bot Fight Mode on.

**Decision (binding; amends the [transition](#canonical-cicd-approval--2026-12-06)).** The old setup no longer keeps working until each step replaces it: PMCP has no Cloudflare deployment. `pmcp.gunesis.net` does not resolve until a promotion deploys production (step 6), and the release candidate appears at step 3. Workers Builds is gone now rather than at step 3. The Phase 86 workflows `e2e-cloudflare-oauth.yml` and `diagnose-phase86-recovery.yml` cannot run; they are deleted at step 5. `PMCP_FREE_TIER_VERIFIED` has no deployed Worker left to gate. Everything is recreated only by the #24 workflows, from the snapshot.

## pulsyflux-queue removed; Access organization and sign-in methods managed by the workflow — 2026-12-06

**Context.** After the [clean slate](#cloudflare-clean-slate--2026-12-06), the operator directed: "pulsyflux-queue needs to go, The Access organization and both sign-in methods, email PIN and Cloudflare account members, are kept. this needs to be recreated as part of the git workflow, so you need to record this on #24 to rebuild later".

**Deleted by the agent through the Cloudflare connector:** the Workers Builds trigger of `pulsyflux-queue` (GitHub `gunesis-game/pulsyflux-queue`, branch `main`, deploy `npx wrangler deploy`), its repository connection, the `pulsyflux-queue build token`, its custom domain `gunesis.net` (the apex DNS record went with it) and the Worker `pulsyflux-queue` (fetch handler, no bindings, no cron). It is not part of PMCP and is not recreated. Verified afterwards: no Workers, no Worker domains, no DNS records in `gunesis.net`, no Workers Builds tokens.

**Not touched:** the D1 database `gunesis-event-store-db` (no tables, bound to no Worker), which is not PMCP's.

**Decision (binding).** The Access organization and both identity providers are permanent settings that `cloudflare-config` owns, so a rebuild from an empty account works. The workflow creates each one when it is missing (`POST /accounts/{account_id}/access/organizations`, `POST …/access/identity_providers`) and otherwise brings it to the recorded settings:
- **Organization:** auth domain `black-surf-581c.cloudflareaccess.com` and the settings in the [snapshot](cloudflare-snapshot-2026-12-06.md#access-organization-and-identity-providers-account-permanent-kept). The auth domain is the Worker's issuer (`https://black-surf-581c.cloudflareaccess.com`); a recreated organization may get a different one, so `deploy` reads the issuer from the live organization rather than from the config file.
- **Identity providers:** One-time PIN (email PIN, the only one the PMCP applications allow) and Cloudflare (account members, `restrict_to_account_members: true`). Their IDs are generated by Cloudflare, so the applications refer to them by type, resolved at apply time.

They stay in the account for now; the workflow takes them over at step 2.

## Identity providers deleted — 2026-12-06

**Context.** Asked whether the two identity providers should be deleted too, the operator answered: "yes clean it up the github worklflow will need to set it up again".

**Deleted by the agent through the Cloudflare connector:** the identity providers One-time PIN (`1b67510e-b05e-4ed2-9441-f73c2ff63163`) and Cloudflare account members (`1328431c-9479-43ca-8853-d78e77229ef0`). Verified afterwards: no identity providers remain. This replaces "They stay in the account for now" in the [previous entry](#pulsyflux-queue-removed-access-organization-and-sign-in-methods-managed-by-the-workflow--2026-12-06): `cloudflare-config` creates both on its first apply, with new IDs.

**Kept, because the API cannot delete it:** the Access organization `black-surf-581c.cloudflareaccess.com`. The workflow brings its settings to the recorded values. Also kept: `pmcp-cicd-master`, Bot Fight Mode on, and the D1 database `gunesis-event-store-db` (not PMCP's).

## D1 database deleted — 2026-12-06

The operator directed: "yes clean this up: gunesis-event-store-db". The agent deleted the D1 database `gunesis-event-store-db` (`514695b4-2598-4eb8-a35e-04a99bffee14`, no tables, bound to no Worker, not PMCP's) through the Cloudflare connector. Verified afterwards: the account has no D1 databases. It is not recreated.

## Step 2 built; MCP server managed by the workflow — 2026-12-06

**Step 2 built.** `cicd/cloudflare.json` (desired state, permanent and temporary), `scripts/cicd/cloudflare-api.mjs`, `scripts/cicd/tokens.mjs` (mint, revoke, sweep per-run tokens), `scripts/cicd/cloudflare-config.mjs` (plan, apply, restore), the reusable `cloudflare-config.yml`, the manual `configure-cloudflare.yml` and `maintenance-token-sweeper.yml`, with unit tests. CI run 47646796119 passed on `fedb0b8`. The plan-only Configure Cloudflare run 47647022247 (rc) minted and deleted its token and planned: organization ok, Bot Fight Mode ok, create both identity providers, the rc Allow policy "PMCP RC Access" and the rc Access application "PMCP RC". The RC Worker and `pmcp-rc.gunesis.net` come at step 3.

**Context.** The first build left out the [MCP server](cloudflare-snapshot-2026-12-06.md#mcp-server-pmcp-access-ai-controls) because `pmcp-cicd-master` lacked "MCP Portals Write". The operator directed: "we need to give master this ability".

**Changed by the agent through the Cloudflare connector:** `pmcp-cicd-master` gained "MCP Portals Write" and "MCP Portals Read" in its account policy. Its value, status (active) and no-expiry are unchanged, so the stored `CLOUDFLARE_MASTER_TOKEN` stays valid.

**Decision (binding).** Each stage has an MCP server that `cloudflare-config` owns, as in the snapshot: `pmcp-rc` ("PMCP RC", `https://pmcp-rc.gunesis.net/mcp`) and `pmcp` ("PMCP", `https://pmcp.gunesis.net/mcp`), OAuth, shared OAuth callback on, Secure Web Gateway off. It is created before the stage's Access application, whose destinations are the MCP server and the public hostname, and whose DCR allowed URIs again include the dashboard callback for that server ID. A server whose hostname or auth type differs is an error, never replaced automatically; servers the file does not name are reported as unmanaged. The `cloudflare-config` token profile gains "MCP Portals Write".

## Cloudflare configuration applied for rc — 2026-12-06

The operator directed: "Yes, apply rc". Configure Cloudflare run 47649414600 (stages `rc`, apply) minted and deleted its per-run token. It created the identity providers One-time PIN (`453064da-22f4-40d5-8826-af050811ff27`) and Cloudflare account members (`efc9ce2f-c1b9-48df-892f-65b37cea6123`), the MCP server `pmcp-rc`, the Allow policy "PMCP RC Access" (`8df89401-5f06-454a-9765-bf904916434d`, `gunesis.game@gmail.com` only) and the Access application "PMCP RC" (type `mcp`, email PIN only, destinations the MCP server and `pmcp-rc.gunesis.net`). Its verify pass reported every setting ok; the organization and Bot Fight Mode were already ok.

**Verified afterwards (read-only, Cloudflare connector):** those objects, with the application's DCR allowed URIs being the loopback callback, the shared Access callback and the dashboard callback for `pmcp-rc`; account tokens: only `pmcp-cicd-master`. The MCP server's status is `waiting` until the RC Worker exists at step 3.

## Step 3 started: build and deploy — 2026-12-06

**Context.** The operator directed: "Yes, start step 3".

**Design (binding for this step).**
- **CI is the release-candidate pipeline.** It keeps its stages and gains a last job, `Deploy rc`; later steps add integration, `e2e-turso` and `e2e-oauth2` after it. Every push to `main` that is not documentation-only runs it.
- **Build once.** The build job keeps the `wrangler deploy --dry-run` output and, on `main`, saves it in the Actions cache under `pmcp-worker-bundle-<commit>`. `deploy.yml` restores it and fails on a cache miss; it never rebuilds. The deploy prints the bundle's SHA-256 so promotion can compare it.
- **Which commit is deployed.** A commit that leaves a version increment pending is not deployed; the version bot's commit runs CI and is deployed, so the release candidate always carries its final version.
- **Deploy through the API.** `scripts/cicd/deploy.mjs` uploads the bundle with `PUT /accounts/{account_id}/workers/scripts/{worker}`. Settings come from `wrangler.json`; the stage replaces `PMCP_RESOURCE_URL`, `TURSO_DATABASE_URL` (now in `cicd/cloudflare.json` per stage), `PMCP_ACCESS_AUDIENCE` (read from the live Access application) and `PMCP_ACCESS_ISSUER` (read from the live organization). The Turso tokens are secret bindings. It turns workers.dev and previews off and attaches the hostname as a custom domain.
- **Schema.** `scripts/cicd/database-schema.mjs` initializes an empty stage database with the bundled schema, or stops the deploy if an existing one differs.
- **Smoke check.** An unauthenticated request to `https://<hostname>/mcp` must be answered by Access (401 with a challenge, or a redirect to the team domain); an answer from the Worker itself fails. `PMCP_FREE_TIER_VERIFIED` stays `false` until step 5, so the release candidate Worker refuses requests that pass Access.
- **Token.** A new `deploy` profile: Workers Scripts Write, Access Apps and Policies Read, Access Organizations Read; zone Workers Routes Write, DNS Write, Zone Read. Expiry is the 15-minute job timeout plus the margin.

## Turso group credentials accepted — 2026-12-06

**Context.** The first release-candidate deploy (CI run 47650904824, commit `a8c9114`) stopped at the schema step, before any Cloudflare change: "Distinct database-scoped Turso credentials required." The application required both Turso credentials to name one database id ([spec/security.md](../../spec/security.md), the 2026-12-01 trust amendment), while the [five-secret decision](#github-secrets-reduced-to-five--2026-12-06) made them group tokens. The agent offered two options: accept group-scoped credentials, or keep database-scoped ones with four Turso secrets. The operator chose: "Yes, option A".

**Decision (binding; amends the database-scoped credential requirement in spec/security.md).** `TursoSessionClient` accepts a read-write (`a: rw`) and a read-only (`a: ro`) credential that name the same scope: the same database (`id`) or the same Turso group (`gid`). A credential naming both or neither is refused, as are mixed scopes, equal tokens and swapped roles. Every other requirement of the trust amendment is unchanged.

**Accepted consequence.** With group credentials the configured database URL alone selects the database (`cicd/cloudflare.json` per stage), as already accepted for the five secrets. The schema step prints the claim names (never values) of both tokens when the credential check fails.

## Bot Fight Mode off for the deploy smoke check — 2026-12-06

**Context.** With group credentials accepted, the version commit's deploy (CI run 47651510603, commit `2286dfc`) initialized the empty rc database ("Schema ok for rc"), uploaded `pmcp-rc` (1 module, bundle sha256 `f54ed07a497eca7b87e6e13467f91bf6fed6b59c61a79302aaa00d723dfb7550`), turned workers.dev and preview URLs off, attached `pmcp-rc.gunesis.net` and deleted its token. The smoke check then failed: Bot Fight Mode challenged the GitHub runner, so the check could not see whether Access answers in front of the Worker. The agent offered two options: turn Bot Fight Mode off for the smoke check only, or keep it on and check Access through the API. The operator chose: "Yes, option A".

**Decision (binding).** Bot Fight Mode off is a [temporary setting](#permanent-and-temporary-cloudflare-configuration--2026-12-06) of every deploy. `deploy.yml` turns it off just before the smoke check and back on in an `always()` step; its final job (in the `pmcp-cloudflare` group) mints a 5-minute `deploy` token and turns it on if it is still off; the sweeper's `cloudflare-config restore` is the last backstop. The `deploy` token profile gains zone "Bot Management Write". A challenge during the check is retried while the change takes effect.

**Accepted consequence.** The whole zone `gunesis.net` is without Bot Fight Mode for about a minute on each deploy, release candidate and production.

## Step 3 built: release candidate deployed — 2026-12-06

CI run 47652083294 (commit `36f615f`) passed every job and deployed the release candidate: "Schema ok for rc"; minted `pmcp-run-47652083294-1-deploy`; "Uploaded pmcp-rc: 1 module(s), bundle sha256 f54ed07a497eca7b87e6e13467f91bf6fed6b59c61a79302aaa00d723dfb7550" (the same bundle as run 47651510603); workers.dev and preview URLs off; custom domain already attached; Bot Fight Mode turned off; the smoke check was challenged once, then "Access answered 401 with a challenge" at `https://pmcp-rc.gunesis.net/mcp`; Bot Fight Mode turned on; token deleted. The final job minted a 5-minute token, found Bot Fight Mode already on and deleted the token.

**Verified afterwards (read-only, Cloudflare connector):** the only Worker is `pmcp-rc` (tag `stage:rc`); its bindings are the plain settings from `wrangler.json` with the stage values (`PMCP_RESOURCE_URL` `https://pmcp-rc.gunesis.net/mcp`, `TURSO_DATABASE_URL` the rc database, issuer the team domain, `PMCP_FREE_TIER_VERIFIED` `false`) and the two Turso tokens as secret bindings only; observability on with invocation logs and traces off and query strings redacted; workers.dev and previews off; custom domain `pmcp-rc.gunesis.net` → `pmcp-rc` (proxied); Bot Fight Mode on; the only account token is `pmcp-cicd-master`. The MCP server `pmcp-rc` stays `waiting` (never synced): the Worker refuses requests while the activation gate is closed, which ends in step 5.

**Commits.** `a8c9114` (build once, deploy), `cde1fb2` ([group credentials](#turso-group-credentials-accepted--2026-12-06)), `36f615f` ([Bot Fight Mode off for the smoke check](#bot-fight-mode-off-for-the-deploy-smoke-check--2026-12-06)). Next: step 4, release-candidate database integration and `e2e-turso`.

## Deploy checks the hostname's DNS record — 2026-12-06

**Context.** The operator asked whether the workflows make sure the DNS record for `pmcp-rc` exists. The agent answered that it exists only because attaching the Worker custom domain makes Cloudflare create it, and that a deploy checked the custom domain but not the record: a record deleted on its own would have been reported by the smoke check but not repaired. The operator directed: "Yes, add it".

**Decision (binding).** After attaching the custom domain, `deploy.mjs` reads the zone's DNS records for the stage hostname. Without a proxied A, AAAA or CNAME record it detaches the custom domain and attaches it again, so Cloudflare recreates the record, then checks again and fails the deploy if the record is still missing. The `deploy` token's DNS Write covers the read; the custom domain calls use Workers Scripts Write and Workers Routes Write as before.

## Step 4 started: release candidate database — 2026-12-06

**Context.** The operator directed: "Yes, start step 4".

**Design (binding for this step).**
- **Pipeline.** CI's last job calls `release-candidate.yml` for the commit it deploys: reset the release candidate database → `deploy rc` → `integration` → `e2e-turso`. The calling job is in the concurrency group `pmcp-release-candidate` (not cancelled), so one release candidate runs at a time and no run resets the database under another run's tests. A newer waiting run replaces an older waiting one, as GitHub does for every concurrency group; the newest commit is the release candidate.
- **Reset.** `scripts/cicd/test-database.mjs reset` drops every trigger, view, index and table in the release candidate database (SQLite and provider internals excepted) and checks it is empty; the deploy then initializes the schema.
- **Tests never touch production.** The three live Turso scripts took the production host as a constant. They now take the release candidate host from `cicd/cloudflare.json` through `testDatabaseHost()`, which refuses a configuration where it equals production, and refuse any other host.
- **`integration`** runs the read-only credential probe and the functional regression. **`e2e-turso`** runs the response-loss modes, `network-failure` then `commit-loss`. Both are callable only.
- **Approval.** The response-loss modes needed an explicit per-run approval because they committed a probe row to production. On the release candidate database the tests are the approval (#24 point 3); a probe row left by a failure is dropped by the next reset, so the manual `recovery` mode is no longer wired.
- **Credential probe.** Its database-identity check follows the [same-scope amendment](#turso-group-credentials-accepted--2026-12-06): both tokens name the same database (`id`) or the same group (`gid`).
- **Open: usage check.** #24 requires the pipeline to check Turso usage and stop before the Free limit. Account usage is read through the Turso Platform API, which needs a platform token; the [five-secret decision](#github-secrets-reduced-to-five--2026-12-06) has none. Not built in this step; put to the operator.

## First release-candidate run; network-failure taken out of e2e-turso — 2026-12-06

**Run.** CI run 47654970501 (commit `bac59c1`, after `9d33b59` and the reset fix that leaves Turso's internal `__turso_internal_mvcc_meta` alone): the reset dropped 18 objects; the deploy initialized the schema and passed its smoke check; `integration` passed every check (credential scope claims match, restricted-token denial, schema, writes, rollback, budgets). `e2e-turso`'s `network-failure` mode failed at "fresh writer admission after pre-commit response loss" (probe `network-acceptance-baf71318-d179-45e2-a11d-5bf37b574fcc`; the pre-commit row was rolled back and verified absent).

**Agent error and correction.** This is the failure observed twice on 2026-12-01 and accepted by the operator's [abandoned-session availability-risk amendment](https://github.com/gunesis-game/pmcp/blob/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records/risk-decisions-phases-68-77.md), which closed that gate and says: "Do not … repeat identical fault injection to reopen the accepted limitation absent a material change in evidence or implementation." Putting `network-failure` in every release-candidate run repeated it; the agent did so once, against the release candidate database only. `e2e-turso` now runs `commit-loss` only, the open response-loss gate, which passed against production on 2026-12-01. No acceptance requirement changes.

## Sixth secret: Turso usage check — 2026-12-06

**Context.** #24 requires the pipeline to check Turso usage and stop before the Free limit; step 4 left it [open](#step-4-started-release-candidate-database--2026-12-06) because the [five secrets](#github-secrets-reduced-to-five--2026-12-06) include no Turso platform token. The operator asked whether the pipeline checked only the database size and not the account's metrics, and on the agent's options chose: "Sixth secret".

**Decision.** `TURSO_PLATFORM_API_TOKEN` is the sixth and only added GitHub secret: a Turso platform token named `pmcp-cicd-usage`, pinned to the `default` group with the Read-only permission ("Read databases, groups, configuration, usage"). The operator created it and stored it on 2026-12-06. The agent's first instructions named a CLI scope; the dashboard offers group pinning and a Read-only permission instead, and the operator chose those. Everything else in the five-secret decision stands.

**Built.** `release-candidate.yml` starts with a `usage` job; the reset needs it. `scripts/cicd/turso-usage.mjs check` reads the organization's plan (`/subscription`), the plan's quotas (`/plans`) and this month's usage (`/usage`, summed over databases), prints each figure, and fails when rows read, rows written or storage reach 80% of the quota, or when the token cannot read them. It only reads.

**Run 47655457262** (commit `e1720c8`): the first complete release candidate, before the usage check: reset (21 objects), deploy (schema, smoke), `integration` and `e2e-turso` commit loss ("Reconciled commit row count: 1") passed.

## Usage check reads usage only — 2026-12-06

**Run 47656244364** (commit `fe593c6`): the `usage` job stopped the release candidate before the reset: `/v1/organizations/marchuanv/subscription` answered 403 to the group-pinned read-only token. The check now reads only `/usage` and compares it with the Free plan's published limits kept in `scripts/cicd/turso-usage.mjs` (500 million rows read, 10 million rows written, 5 GB storage taken as 5e9 bytes, per month), which is what #24 asks: stop before the Free limit. Errors now include Turso's error text, which never holds the token. If `/usage` is refused too, the check keeps failing closed and the token's permission goes back to the operator.

## Usage check reads each database's usage — 2026-12-06

**Run 47656559037** (commit `2501ffc`): Turso refused `/usage` to the group-pinned token: "group-scoped token cannot access org-level resources". The operator then replaced the secret with an organization-wide token; asked whether it was Read-only, the operator answered "no id does not have read only" and "there is no option for readonly it is either full org access or not". With that full-access token the rerun (attempt 2) passed every job: usage 2804 rows read, 237 rows written, 16384 storage bytes (0.0% of each Free limit); reset (21 objects); deploy; `integration`; `e2e-turso` ("Reconciled commit row count: 1").

**Decision.** A full-access organization token is not kept: it could delete every database and mint tokens. The agent proposed reading each database's own usage, which is not an organization-level resource, with the read-only token pinned to `default`; the operator recreated that token ("done updated the token back to default (2 dbs)"). `scripts/cicd/turso-usage.mjs` now reads `/v1/organizations/marchuanv/databases/{name}/usage` for the rc and production databases (names from `cicd/cloudflare.json`), sums them and compares with the Free limits. The organization has those two databases only, all in `default`; a database added outside the stages would not be counted.

## Continued — 2026-12-06

This file reached the 40 KB limit after step 4. Steps 5 to 7 are recorded in [cicd-pipelines-steps-5-7-2026-12-06.md](cicd-pipelines-steps-5-7-2026-12-06.md).
