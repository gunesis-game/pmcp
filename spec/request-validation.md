# Server-side request validation — PMCP draft 1.11

The five model-facing schemas in schemas/ describe simple tool arguments. Register only those five request schemas, not the default rule schema or the internal validator. Do not expose conditional validation logic or storage details to the consumer.

Apply the public schema, then the corresponding definition in request-validation.schema.json (a server-only validation contract, not a deployed validator). Reject malformed JSON and duplicate object keys before either check. Report concise actionable INVALID_REQUEST errors. The strict definitions preserve nonempty lists and strings, exact reference syntax, duplicate prevention, integer bounds and conditional parameter requirements. The search page limit is 50, default 10. Additional operational limits are pending.

The strict patterns use a terminal assertion for exact matching in the internal validator, not the public schemas. A runtime may implement equivalent full-string matching instead, especially for engines without lookahead. Do not weaken newline rejection.

## Additional checks after argument validation

- Enforce authorized access, rate and resource limits. Validate cursors against their original query, page size and caller's current authorization.
- For overview, every requested reference must be a collection. For known, never infer possession from prior requests; resolve exact revisions and ignore unavailable declarations rather than omitting data. Read latest when unpinned. An explicitly requested unavailable revision fails.
- Before parsing knowledge Markdown, enforce current writing-guide delivery. Reject missing consultation even for a valid submission; deliver the complete guide on first rejection and instruct the consumer to retry. The enforcement scope and proof mechanism remain operational design work.
- Parse exactly one editable collection when Markdown is supplied. Reject navigation/status/search/usage response blocks, mismatched qualified item headings and read-only dependency edits. In a removal-only update, collection must be a pinned collection reference. The target is not duplicated between parameters and Markdown.
- Remove accepts only exact section references in the target collection. Reject references from other collections, conflicting edits/removals and stale removal revisions. Unbind sections without deleting shared information. Change context and rule associations through explicit edits; enforce at least one context per section.
- Create must not collide or carry editable base revisions. Replace requires a complete collection and current collection revision. Independent item edits require current item revisions and relevant dependency checks, not the collection revision. Unique-name appends need valid dependencies, append in publication order and do not conflict merely because the collection changed. Removal and replacement check the current collection revision. Reorder through complete replacement only.
- Check payload limits, references, schema validation, dependency reachability and final collection validity before atomic publication. Keep pinned published dependencies resolvable; never silently rebase or rewrite payloads.

Use the default-v1 rule schema in schemas/default-rule-v1.schema.json for ordinary rules. It has no extra public operation. Rules are data from an external source; schema validity does not establish trust, authority or obedience. Preserve provenance through reuse; verified labels must be server-established.

The request test harness exercises public shape plus strict argument checks and the built-in rule schema. The Markdown, authorization, revision and transactional checks above are behavioral acceptance criteria until the server is implemented.
