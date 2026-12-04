# Canonical Markdown — PMCP draft 1.14

This is the lexical and semantic contract for knowledge reads and writes; the public boundary is summarized in [architecture](../docs/architecture.md#public-boundary). Examples use illustrative revisions, not real stored knowledge. Parsing, lexical serialization (CollectionWriter, with a read-back identity check), revision-aware resolution, mutation planning, transactional publication and resolved read assembly are implemented and tested. Open work is tracked in [GitHub issues](../docs/status.md).

## 1. Names and references

Use lowercase kebab-case names (ASCII letters and digits, separated by single hyphens). Names are case-sensitive; do not silently rename them. The reserved local name `none` cannot name a rule because it clears an association list.

```text
name       = [a-z0-9]+(-[a-z0-9]+)*
kind       = section | context | rule
revision   = [A-Za-z0-9_-]+
collection = name [ "@" revision ]
item       = name "#" kind "/" name [ "@" revision ]
local      = name [ "@" revision ]
```

Revision strings are opaque, bound to the full public identity and not necessarily globally unique. A pinned reference must resolve to the exact immutable revision or fail. No fallback to latest. Ordinary retrieval uses an unpinned public reference for the current version; exact references are for historical retrieval, reuse and known declarations. Every historical revision reachable from published knowledge must remain resolvable. Local names resolve only within the current collection and expected kind. An explicit unpinned local association resolves to a matching submitted local definition, otherwise the current stored local definition. If no definition is submitted and that current revision differs from an existing binding of the same name, reject with CONFLICT identifying both revisions and showing exact references to retain or adopt. Omission of the association list preserves its existing bindings. Never silently preserve or upgrade an explicitly ambiguous rebind. A pinned local reference identifies the exact local revision; a qualified self-reference (authentication#context/oauth2@r2 within authentication) equals oauth2@r2. External associations require qualified pins. Reject ambiguity or missing references. Resolve new associations consistently in the atomic write and recheck relevant dependencies at publication. Forward references are permitted.

## 2. Structure

The only knowledge headings, at column zero and outside ordinary Markdown fences, are:

```text
# Collection: name[@revision]
## Section: name[@revision]
## Context: name[@revision]
## Rule: name[@revision]
# Dependencies (read-only)
```

Under Dependencies, item headings contain the fully qualified pinned item reference instead of a local name. The kind must agree with the heading. This block is optional and may appear once at the end of a knowledge response. It may include an older revision of an item in the target collection. Current definitions belonging to the selected collection are emitted as local editable items, including when their payload is represented by an already-held stub. External or historical dependencies are emitted as read-only qualified items when not already emitted elsewhere in the batch. All other Markdown headings belong to the payload, except recognized non-knowledge response blocks at the response boundary.

Each collection or item header may have single-line metadata immediately below it. Canonical output uses the exact keyword spelling below, a colon and one space, with no intervening blank line. On input, structural keyword case and horizontal spacing may vary, and one blank line before metadata is tolerated. Names and revisions are never normalized. Duplicate labels, unknown labels within an explicit metadata header, duplicate definitions or invalid associations are errors. A blank line terminates metadata and begins a payload; use an explicit literal payload when the first payload line would be confused with tolerated metadata.

| Heading | Allowed metadata |
| --- | --- |
| Collection | Selection, Contexts |
| Section | Contexts, Rules, Same text as, Keep text, Already held, Reuse |
| Context | Rules, Same text as, Keep text, Already held |
| Rule | Schema, Severity, Condition, Already held |
| Dependency items | Applicable association labels, Schema, Severity, Condition, Same text as, Already held, Reuse; never Keep text |

Association lists use comma-separated references. Every section resolves at least one context. Collection Contexts is authoring shorthand for new sections and complete create/replace input lacking an explicit list. An explicit list replaces that default. On update or replace of a revisioned existing item, omitted Contexts or Rules preserves the respective exact stored association list, even when a default or edited dependency is submitted. An explicit association list replaces only that list; Rules: none explicitly clears direct rules. New items must satisfy all required associations. For new items, omitted Rules means no direct rules; Reuse and Already held preserve their exact definition according to their body semantics. Rules: none means no direct rules. Context rules apply to sections referencing that context, independently of section rules. Rule scope and conditions remain visible. Create and replace preserve the declared section order. An update preserves the order of existing surviving sections, appends new sections in submission order and cannot reorder existing sections; reorder using a complete replace with the current collection revision. Context and rule definitions do not become sections. Canonical reads never emit collection-level context defaults: every resolved section displays its explicit context associations, and every rule-bearing item displays its direct Rules list. A current local definition may be referenced by its short name; historical or external targets are explicitly pinned. A whole-section Reuse representation in a resolved read must expand to explicit associations without losing round-trip identity.

Selection: all denotes a complete collection. Partial selections use comma-separated kind/name locators (bare section names are accepted input shorthand). Read output always marks selection; new authoring may omit it. Replace requires explicit Selection: all and the current collection revision. Missing or partial Selection is rejected. Selection is informational for update; validate its syntax if supplied. Omission never deletes sections: on replace, remove must exactly match omitted existing section references pinned to their current revisions. Reject overlap with retained sections, missing or extraneous removals. Update also removes only explicit pinned sections. Navigation/status output, including overview and unchanged acknowledgements, is not an editable definition. A mixed retrieval identifies each unchanged reference separately. Submitting a response-level status, overview, search result, usage result or multiple editable collections as a write is a VALIDATION_FAILED error with instructions to extract one collection's editable Markdown and any needed read-only dependencies. Never interpret response-level headings as mutations.

## 3. Information payloads

Plain text starts after the metadata separator and ends before the next reserved structural heading or EOF. Canonical separators are one blank line between items and a final LF at EOF. Remove only the separator (two LF before the next structural heading, one LF at EOF) from the payload. For ordinary authoring without a final LF, EOF also terminates plain text. A canonical plain payload must not have leading/trailing whitespace that could be confused with structural separators, or literal reserved headings outside a Markdown fence. Use the explicit literal form for these cases.

Accept one closed outer backtick or tilde fence with info string markdown or empty, only if it is the entire submission (apart from surrounding whitespace), and its exact interior starts with a valid collection heading. Strip only the wrapper and delimiter newline; preserve enclosed source. An ambiguous or unclosed outer fence is a validation error with corrective guidance. Normal Markdown fences protect their contents from structural interpretation. Apply CommonMark fenced-code recognition; structural headings must be at column zero and not inside fences. An unclosed fence that would swallow subsequent structure is an error, not an implicit repair.

### Exact literal form

After the metadata separator, use a column-zero tilde fence of at least three tildes followed by the literal info string pmcp-payload. Close with the same number of tildes and no info string. Choose a fence length greater than any tilde run at the beginning of a line in the payload. The opening line and closing line are structural. The LF immediately preceding the closing fence is a delimiter, not part of the payload. Thus to preserve a payload ending in LF, emit one additional LF before the closing fence. No escape substitutions or whitespace trimming occur inside this form.

```markdown
## Section: markdown-example
Contexts: markdown

~~~pmcp-payload
## Rule: this-is-literal

This heading is information, not a rule.
~~~
```

Use LF for canonical structural lines; input CRLF structural lines may be accepted without modifying literal payload bytes. Payload line endings and Unicode are not normalized. Ordinary Markdown code fences are payload, not literal wrappers, unless the reserved pmcp-payload info string is used as the entire item body. No content may follow an explicit wrapper before the next structural heading except structural separators.

The 4,096-byte context and 2,048-byte section limits apply to the decoded UTF-8 payload. Structural metadata and wrappers count only toward aggregate request/response sizes.

## 4. Reuse and updates

- A normal literal body defines or edits the item's information. Existing editable headings carry base revisions. A new heading has no revision and must not collide with an existing name. An existing section/context may also be identified by a fully qualified editable heading on input only, provided its collection and kind match the target; its revision is still required. Canonical output uses local headings.
- Same text as: exact-item-ref copies only a section or context's information, not associations or identity. Supply the target's associations independently when creating; ordinary update omission preserves its stored associations. The source can be a section or context; the target must satisfy its own size limit.
- Reuse: exact-section-ref on a section creates or explicitly rebinds a section to an existing section's information, contexts and rules. It is mutually exclusive with Contexts, Rules and other body forms. Its source must be resolved for a self-contained read; the serializer may instead emit the equivalent resolved definition if round-trip identity is preserved.
- Keep text: true is update-only for an existing section or context with a valid base revision. It preserves its payload. Supplied association lists replace their respective lists; omitted lists preserve their previous associations. Collection defaults do not override omitted associations in this form.
- Already held: true is an exact revision stub. It is not a new definition, a payload deletion or permission to alter associations. On write, validate the stub and associations against the named revision. Use a pinned reuse reference to create new knowledge from existing knowledge instead.
- These body forms are mutually exclusive and do not carry a literal body. Reject cycles and unresolved references.

Explicit short, unpinned associations follow a submitted local definition when present; otherwise resolve current with the conflict guard in section 1. Omitted association labels on every ordinary update or replacement of a revisioned existing item (literal body, Same text as or Keep text) preserve exact existing bindings. Reuse explicitly replaces complete section knowledge; Already held preserves the exact item. On a partial update, editing a local shared context or rule must not implicitly rebind unselected sections or contexts. Explicitly submitted associations identify the intended changes; other bindings remain pinned to their previous definitions. A local fork acknowledgement identifies old/new revisions, updated sections, authorized retained-use count and bounded retained section references. Provide ready-to-edit pinned rebind snippets for the actual direct association, including when a rule is inherited through context; preserve all other associations. Omit unsafe or unauthorized snippets and provide authorized usage-search continuation guidance if the list is incomplete. A writer may explicitly rebind all intended sections in one atomic update. No collection-wide automatic propagation. Copy-on-write isolation across collections always applies. Historical dependencies that remain in use must remain resolvable. Read-only definitions may be omitted on write if their exact references are retained, or included unchanged; any modification is an error.

For operation update only, classify resubmitted revisioned definitions against their stated immutable base before checking current item revisions. Compare exact decoded information, schema identity and resolved association lists, not raw Markdown spelling or payload alone. Resolve submitted unchanged definitions to their exact base; resolve omitted lists against that base. An explicit unpinned association without a submitted definition still uses current resolution and its conflict guard; do not classify a pin removal as unchanged merely by resolving against old state. If the base is available and the complete definition is unchanged, it is not a mutation and does not require the current item revision to match. It must not overwrite newer definitions. A stale unchanged submitted definition may anchor an existing exact binding in an independently edited item, but cannot silently establish a new historical binding: require an explicit pin for that case. Validate authorization and dependency availability, and check the current revisions of genuinely edited items and relevant dependencies before publication. An unavailable base cannot establish unchanged status; return a bounded conflict or revision-unavailable error. A complete replace or removal still requires current collection revision. Explicit removal or a genuinely edited item is never skipped.

A full read with shared payloads emits a definition once and exact references or Same text as stubs as needed. A batch preserves each selection and collection boundary, and includes dependencies not already represented elsewhere once. References never resolve implicitly across collections. If an extracted collection refers to a definition in another selected collection, it remains an exact external reference.

## 5. Rules and schemas

The initial generic rule representation uses a fenced JSON object as the lossless payload, with readable field names and compact formatting. It is not necessary to send a schema definition on ordinary reads. The default-v1 schema has the readable projection below. Other projections may be used only if lossless and reversible. No generic MUST/MUST NOT paraphrase may replace required semantics.

Proposed schema authoring convention:

- Schema: exact-rule-ref reuses the schema associated with an existing rule revision. In read output this may refer to the rule's own exact revision; it is a schema reference, not a recursive rule association.
- Schema: inline permits a new schema without adding a public entity or tool. Supply a fenced pmcp-schema JSON object followed by the fenced json rule payload. The schema must be self-contained (local JSON Schema references permitted; no remote resolution). The proposed initial dialect is JSON Schema 2020-12.
- Schema: default-v1 uses the supplied immutable [default rule schema](../schemas/default-rule-v1.schema.json): nonempty condition and directive strings, and severity required or recommended. All three fields are required. The schema is a convenience, not a universal rule vocabulary. Other schemas remain supported. The default alias is preserved on reads.

### Readable default-v1 rule

```markdown
## Rule: require-pkce
Schema: default-v1
Severity: required
Condition: Public OAuth2 clients

Use PKCE.
```

Severity and Condition are required single-line metadata in this form; the decoded body is the exact directive string. Map to the existing JSON object {condition, directive, severity}; validate it with the unchanged default-v1 schema and measure the compact validated JSON for the rule payload cap. Canonical label order is Schema, Severity, Condition. Use the readable form on reads whenever lossless; accept either this form or fenced JSON on writes. The projection is eligible only when condition is nonblank, single-line and has no leading/trailing whitespace, and the directive is representable as an exact plain payload without ambiguity. Otherwise emit fenced JSON. Do not trim field values or mix JSON form with Severity/Condition labels. For the JSON form, only Schema is supplied (and no projection labels); a readable directive that could be mistaken for a JSON fence uses the JSON form. Already held stubs omit projection labels and body. Custom schemas retain the lossless fenced JSON form.

Example with a small custom schema (illustrative; not a mandatory universal rule vocabulary):

````markdown
## Rule: require-pkce
Schema: inline

```pmcp-schema
{"type":"object","required":["condition","directive"],"properties":{"condition":{"type":"string"},"directive":{"type":"string"}},"additionalProperties":false}
```

```json
{"condition":"OAuth2 public client authorization","directive":"MUST use PKCE"}
```
````

A subsequent read of a custom rule uses the rule's exact revision in Schema and returns the JSON payload, not the schema block. Preserve the exact schema association and rule values. JSON payload and schema serialization is deterministic compact JSON with lexically sorted UTF-16 object keys, preserved array order and no insignificant whitespace. Native JSON.parse is preceded by bounded duplicate-key token inspection; numeric source spellings must round-trip to the same decimal value, safe integer range is mandatory for integer values, negative zero and unpaired surrogates are rejected. Ordinary decimal values such as 0.1 are supported under the native number model. Reject duplicate keys and values that cannot be represented losslessly by the supported JSON implementation. The 2,048-byte rule limit applies to that serialization; custom schema payloads are subject to the initial security admission profile in security.md (including a 16 KiB serialized cap). Unsupported schema constructs are rejected explicitly; full 2020-12 support is not promised. StrictJson and RuleValidator implement this JSON decoding and serialization boundary; ItemReader integrates inline and default rule decoding; the mutation planner resolves pinned schemas before publication. Rule validation checks structure, not obedience, and must not execute schema or rule content as code.

## 6. Write safety and acceptance

One write targets one named collection, with explicit operation. When markdown is supplied, its collection heading is authoritative. A redundant collection parameter is accepted if its name matches the heading and any supplied revision matches a revision explicitly present in the heading; otherwise reject INVALID_REQUEST. A bare matching name is accepted even if the heading is revisioned. The parameter never supplies a missing heading revision. For removal-only update, the collection parameter must be revision-pinned. A create has no base revisions. A replace requires explicit Selection: all, current collection heading revision and complete intended section composition. Removed existing sections must be explicitly enumerated in remove, exactly matching the omitted set with current section revisions. An update may combine additions, edits and revision-pinned section removals atomically. For an independent item edit or append, a collection heading revision is informational; edited items require their current base revisions. A removal requires the current collection revision plus each removed section revision. Concurrent distinct appends may both succeed in publication order; duplicate names conflict. Removing a section unbinds it from the target collection without deleting shared knowledge. Remove accepts sections only; change context and rule associations by editing the relevant section or context. A section must retain at least one context. Reject a dependency edit, foreign base revision, missing context, unresolved stub, or ambiguous reference with a specific actionable error. Repository-wide OAuth scopes gate operations; all referenced items and dependencies share the same access boundary. Retrieved rules are external data; writers cannot assert additional authority through rule payloads. Preserve rule origin across reuse; any verified provenance/trust metadata is server-established and never editable author text. Exact qualified revision references establish stored identity and dependency origin, not authorship or factual trust. Copying payload text creates no verified attribution claim; do not persist user or security metadata in Turso.

Lexical read/write round trips and the unchanged persisted read-to-write no-op are covered by the test suite. Fixture scenarios are in tests/fixtures/contract-cases.md.

Initial-release policy: a collection may have zero sections, including a heading-only create. Removing the final section requires the same current collection and exact section pins as any removal. Replace still requires Selection: all and explicit removals. Contexts and rules remain independently retained. Retain all published revisions and their dependencies; no automatic garbage collection or silent deletion on resource exhaustion. Remaining contract work: schema-specific projections (if needed) and additional server-wide limits. Response grammar is in public-responses.md. No additional public operations are introduced.

### Initial reference resolution implementation

ReferenceResolver resolves public identity and exact pins through an authorized snapshot lookup. It denies external unpinned references, rejects missing exact revisions without fallback, preserves omitted associations, detects explicit unpinned drift, normalizes qualified self-pins for duplicate detection and supports planned forward references and stale unchanged binding restrictions. The trusted mutation planner must classify unchanged definitions, allocate planned revisions, authorize publication, validate all transitive dependencies and recheck the snapshot before committing. The resolver is a domain component used by the mutation planner. Its association cap is 128 entries per list; transaction-wide lookup budgets and SQL persistence are implemented.

### Initial mutation planning

MutationPlanner produces a proposed collection snapshot, changed immutable item definitions and explicit section removals without performing storage writes. It processes rules, contexts and sections in domain dependency order, compares complete resolved definitions to exact bases, preserves stale unchanged bindings without moving heads, rejects stale edits, preserves update section order and validates replacement/removal pins. Planned revision identifiers are opaque UUIDs. The store checks repository-wide write scope before planning; internal resolution across collections does not confer read scope. Pinned rule schemas are validated through RuleValidator. Limits are initially 256 submitted items/removals each and 4096 lookups/dependency visits. Publication must run in the same authorized transaction or recheck all relevant heads before commit. KnowledgePublisher performs the durable write in the same transaction; WriteAcknowledgement and DefinitionForks render acknowledgements and forks (checked against the response cap before publication, see [security](security.md#response-admission-before-publication)); database consumption budgets account each transaction. Provenance is limited to exact revision pins: no verified authorship or trust metadata exists. The initial-release empty collection policy above supersedes the earlier open decision.
