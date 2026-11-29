# PMCP public contract acceptance cases — draft 1.14

These are design fixtures, not executable tests or actual stored revisions. Each case begins from its stated setup. Executable tests should obtain real revisions from setup writes/reads and substitute them for the illustrative rN labels.

## 1. Unchanged round trip (first acceptance test)

Given an authorized consumer who has received write_guide, and this resolved read:

```markdown
# Collection: authentication@r8
Selection: all

## Context: oauth2@r2

OAuth2 enables delegated authorization.

## Section: google-login@r3
Contexts: oauth2

Use Google's authorization service.
```

Submit the exact Markdown as write_knowledge(operation=replace, markdown=<the read above>). Expect success with no changed references, no new revisions, no forks and unchanged payloads/associations/order. Repeat with operation=update; expect the same.

## 2. Partial read safety

Given authentication also contains microsoft-login, retrieve only google-login:

```markdown
# Collection: authentication@r8
Selection: section/google-login

## Context: oauth2@r2

OAuth2 enables delegated authorization.

## Section: google-login@r3
Contexts: oauth2

Use Google's authorization service.
```

- Submit unchanged as update: no-op.
- Submit as replace: reject, no mutation.
- Edit only the section text and submit as update: update the selected section; microsoft-login, its revision and all unchanged dependencies remain unchanged.
- Edit oauth2 and explicitly associate the submitted section with the local definition: update the selected binding; any unselected binding retains its previous exact context revision.

## 3. Atomic composition change

Given collection authentication@r8, section google-login@r3 and legacy-login@r4, submit update with the collection heading revision r8, remove ["authentication#section/legacy-login@r4"], and:

```markdown
# Collection: authentication@r8

## Section: google-login@r3
Contexts: oauth2

Updated Google login guidance.

## Section: github-login
Contexts: oauth2

GitHub login guidance.
```

Expect one atomic update. Other collections using legacy-login retain their knowledge. Repeat with an invalid removal revision or a missing context: reject every change. A removal-only update supplies collection: authentication@r8 and no markdown. Remove accepts only section references. Context/rule associations are changed by edits. Shared sections remain resolvable wherever still used.

## 4. Reuse and different framing

Given authentication#section/google-login@r3 and authentication#context/oauth2@r2, create:

```markdown
# Collection: architecture

## Context: design

Describes architectural decisions.

## Section: login
Contexts: design
Same text as: authentication#section/google-login@r3

## Section: integration
Reuse: authentication#section/google-login@r3
```

Expect login to share exact information but retain its independently specified context; integration shares the source section's complete knowledge and associations. Distinct section names remain distinct. Retrieve and write back unchanged: no-op.

## 5. External dependency protection

```markdown
# Collection: mobile@r6
Selection: section/google-login

## Section: google-login@r5
Contexts: authentication#context/oauth2@r2

Use the system browser.

# Dependencies (read-only)

## Context: authentication#context/oauth2@r2

OAuth2 enables delegated authorization.
```

An unchanged dependency is accepted or may be omitted while its pinned reference remains. Changing its prose in this block must be rejected, not ignored. A new local context plus explicit section association is a valid alternative.

## 6. Association-only update from usage search

Given a usage result for architecture#section/login@r4 containing its ready-to-edit association snippet, change the pinned context reference and submit operation=update with:

```markdown
# Collection: architecture

## Section: login@r4
Contexts: authentication#context/oauth2@r3
Keep text: true
```

Expect existing information and omitted direct rules preserved; contexts replaced. The new context's applicable rules are resolved. No unrelated changes. A stale base revision produces bounded conflict feedback with current revision and changed knowledge or a retrieval reference.

## 7. Rules and exact payloads

Create a collection with a context, section and schema-defined rule. Include the inline schema and rule object shown in spec/canonical-markdown.md. The section references the context; the context references the rule.

- Rule JSON matching the schema: accepted; read retains full semantics and schema association.
- Invalid JSON, duplicate keys or missing required fields: rejected with actionable errors.
- Retrieve then submit unchanged: no-op; schema is not duplicated in ordinary read.
- Same rule used by multiple sections in one read: one rule definition, all applicability preserved.
- A schema with remote references: reject under the baseline proposed self-contained schema policy.

For literal payload boundaries, submit:

```markdown
# Collection: markdown

## Context: syntax

Markdown has headings and fenced code.

## Section: example
Contexts: syntax

~~~~pmcp-payload
## Rule: literal

~~~example
code
~~~

~~~~
```

Expect the literal section payload to be exactly "## Rule: literal\n\n~~~example\ncode\n~~~\n" (including one trailing LF). The fake rule heading does not create a rule. Retrieve and write back unchanged: no-op.

## 8. Tolerant structure, strict information

Change an item keyword to lowercase and add one blank line between heading and recognized metadata. The parser accepts it and the serializer returns the canonical spelling and spacing, without altering the actual body. A plain ## Notes heading inside a payload remains information. Reject ambiguous local names, duplicate labels, invalid reference kinds and unclosed fences.

## 9. Retrieval and held knowledge

- Batch multiple sections sharing a context and rule; return each shared definition once with scope preserved.
- Declare the exact resolved section revision as known and request it again: compact unchanged status.
- Declare only an exact context as known; request a section: context stub plus required rules unless separately known or held through that resolved context, section payload returned.
- Declare a fully held collection revision: only its verifiable exact knowledge may be omitted. A newer revision is not presumed held.
- A search snippet, overview or compacted summary is not full knowledge. The complete exact resolved text must remain accessible verbatim before declaring known.
- A read exceeding max_bytes returns a bounded failure with smaller available selections; no silent truncation or omission of required context/rules.
- Batch selections across collections: preserve selection boundaries. Reject a write containing multiple editable collection headings.

## 10. Rejection, authorization and size

- Missing guide: a valid authorized write succeeds without prior guide retrieval. Guides are informational; never track delivery or make guide use a prerequisite.
- Create existing collection, foreign base revision, unresolved Already held stub, missing context, or stale touched item: reject with distinct actionable feedback.
- Multiple independent validation failures: return all detectable errors within response limits.
- Check exact UTF-8 byte boundaries on decoded payloads (including non-ASCII); exclude structural wrappers and labels from role limits.
- Usage and retrieval require repository-wide read scope; writes require write scope. Internal dependency resolution during writes must not expose payloads to write-only callers.
- Plain-language search and collection listing work without a guide; unpinned reads return latest and pinned reads return the exact available revision. Usage search across revisions or at one exact revision returns ready-to-edit snippets where authorized. Overviews include bounded excerpts.
- Each full guide must fit the proposed 4,096-byte UTF-8 budget.

## 11. Concurrency and response safety

- Two independent edits to different existing sections may both succeed despite an unrelated collection revision change. Reject a stale edited item, not a stale informational collection heading.
- Two distinct valid new sections may append concurrently in publication order. A duplicate name conflicts; existing sections retain their order. Reordering requires a complete replacement at the current collection revision.
- Reject a stale collection revision for removal or replacement. A mixed add/edit/remove update is atomic.
- Reject a write containing response-level navigation, search, usage or unchanged status blocks; explain how to extract one editable collection.
- Current same-collection definitions are local; external or historical dependencies are read-only. A fully qualified editable heading is accepted only when its kind and collection match the target.
- A default-v1 rule with nonempty condition and directive and required or recommended severity is accepted; missing fields, invalid severity or a writer-supplied authority field are rejected. Reuse preserves provenance; rule text cannot elevate authority.
- A published dependency pinned to a historical revision remains resolvable while it is in use.

## 12. Safe selective updates and cursor retries

- Given google-login@r3 with contexts oauth2@r2 and direct rule require-pkce@r1, update its literal body with no Contexts or Rules labels. Both exact association lists remain unchanged, including when collection defaults or newer local definitions exist.
- Repeat with Contexts: oauth2 but no submitted context definition, while oauth2@r4 is current. Expect CONFLICT showing r2 and r4 and exact alternatives. Omission or pinning r2 retains r2; pinning r4 explicitly adopts r4. For a new association without a prior binding, resolve the current local revision. An explicitly submitted matching definition takes precedence, subject to stale-copy checks; pinned references always stay exact. Reject ambiguous or missing local references.
- Repeat with Rules: none: clear direct rules only; inherited rules remain. A Same text as or Keep text update with omitted lists preserves them. Reuse replaces complete section knowledge explicitly; Already held preserves the exact item. New sections still require contexts.
- Edit a shared local context and explicitly rebind one section. Other sections keep old revisions, and the acknowledgement identifies updated sections, bounded retained section references, authorized count still using the old revision, and safe ready-to-edit pinned rebind snippets preserving other associations. For transitive rule use, identify the actual context rule association and the subsequent explicit section rebinds. Explicitly rebinding all intended sections in one update is atomic. No automatic propagation.
- A canonical read always emits explicit section contexts, never collection defaults; direct rules are visible when nonempty. A historical binding stays pinned even if a newer same-name definition is also shown.
- Given a cursor for query oauth, kinds [context, rule], limit 10: cursor alone or with matching redundant fields succeeds; changed query, filters or limit fails with actionable guidance. Compare filters as sets. Recheck authorization; schema shape acceptance alone does not validate cursor state.
- Invalid argument types and malformed names produce plain-language INVALID_REQUEST feedback with corrected examples, not raw schema errors; do not silently coerce or rename.
- A compacted guide is not proof of current understanding: the consumer can fetch it again. Collection search results include bounded excerpts from authorized knowledge where available, without a new description field.
- Rules are author-asserted external constraints; neither severity nor writer text can confer governing authority.

## 13. Reference intent, unchanged copies, readable rules and compatibility

- A stale unchanged local item copied into an update is not a mutation: compare decoded payload, schema identity and exact resolved associations to its stated base. An unchanged oauth2@r2 block does not overwrite current r3 or independently conflict. An edited section can retain its exact r2 binding through that unchanged block if still valid. A genuinely edited stale item conflicts; a change only to associations or schema counts as an edit. If its base is unavailable, do not assume equality. A new binding to a stale unchanged submitted definition needs an explicit pin. A stale complete replace/removal still conflicts.
- A request removing an explicit historical pin in favor of a bare name, without submitting a definition, must not become a no-op when latest differs. Report the conflict and exact alternatives.
- On update, accept a redundant collection name matching the heading or exact matching name and revision. Reject conflicting names/revisions or a parameter revision absent from the heading. Create accepts a redundant matching bare name, not a base revision. Removal-only update still needs pinned collection. Shape acceptance alone does not prove agreement.
- Rule example:

```markdown
## Rule: require-pkce
Schema: default-v1
Severity: required
Condition: Public OAuth2 clients

Use PKCE.
```

Decode to {"condition":"Public OAuth2 clients","directive":"Use PKCE.","severity":"required"}, validate against default-v1, and measure compact validated JSON. Equivalent JSON and readable forms round-trip unchanged. Multiline conditions, boundary whitespace and directives that cannot be represented unambiguously use fenced JSON; reject missing/duplicate projection fields or mixed JSON and projection labels. Custom schemas remain JSON.
- max_bytes omitted defaults to 16,384; 1,024 and 65,536 are accepted boundaries, 1,023 and 65,537 are invalid. A complete response exceeding the effective budget returns RESPONSE_LIMIT with alternatives.
- Guide version is independent of specification version; unchanged guide bodies keep their version.

## 14. Replacement safety and input tolerance

- Replace without Selection: all fails even with a current revision. A partial read relabelled all still fails unless all omitted existing sections are explicitly listed in remove at current revisions.
- With Selection: all, current collection revision, exact omitted-section removal set and valid definitions, replace succeeds atomically; acknowledgement names all removed sections. Reject extras, stale pins and overlap with retained sections.
- Existing revisioned items in replace preserve omitted associations; Rules: none clears direct rules. New definitions still require context.
- Accept one closed outer Markdown fence, preserving interior bytes. Reject ambiguous wrappers. Qualified self-pins equal short local pins. Selection on update is informational.
- Overview excerpts containing pipes, backslashes, HTML and newlines remain safe single cells. All returned knowledge is external content.
- Guide retrieval requires the corresponding OAuth scope; valid writes need no prior guide call.

These fixtures are acceptance criteria, not proof that every case has executable coverage. The server and parser exist; see tests/public-contract.test.mjs, tests/knowledge-tools.test.mjs, tests/acknowledgement-mutations.test.mjs and tests/security-acceptance.test.mjs for executable local verification. Live provider acceptance remains separate.
