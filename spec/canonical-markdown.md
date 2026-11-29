# Canonical Markdown — PMCP draft 1.9

This is the proposed lexical and semantic contract for knowledge reads and writes. It refines README §8. Examples use illustrative revisions, not real stored knowledge. The parser and serializer have not yet been implemented.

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

Revision strings are opaque, bound to the full public identity and not necessarily globally unique. A pinned reference must resolve to the exact immutable revision or fail. No fallback to latest. Local names resolve only within the current collection and expected kind. An unpinned local reference must resolve to one submitted definition; an external or omitted definition requires an exact qualified reference. Forward references are permitted.

## 2. Structure

The only knowledge headings, at column zero and outside ordinary Markdown fences, are:

```text
# Collection: name[@revision]
## Section: name[@revision]
## Context: name[@revision]
## Rule: name[@revision]
# Dependencies (read-only)
```

Under Dependencies, item headings contain the fully qualified pinned item reference instead of a local name. The kind must agree with the heading. This block is optional and may appear once at the end of a knowledge response. It may include an older revision of an item in the target collection. All other Markdown headings belong to the payload.

Each collection or item header may have single-line metadata immediately below it. Canonical output uses the exact keyword spelling below, a colon and one space, with no intervening blank line. On input, structural keyword case and horizontal spacing may vary, and one blank line before metadata is tolerated. Names and revisions are never normalized. Duplicate labels, unknown labels within an explicit metadata header, duplicate definitions or invalid associations are errors. A blank line terminates metadata and begins a payload; use an explicit literal payload when the first payload line would be confused with tolerated metadata.

| Heading | Allowed metadata |
| --- | --- |
| Collection | Selection, Contexts |
| Section | Contexts, Rules, Same text as, Keep text, Already held, Reuse |
| Context | Rules, Same text as, Keep text, Already held |
| Rule | Schema, Already held |
| Dependency items | Applicable association labels, Schema, Same text as, Already held, Reuse; never Keep text |

Association lists use comma-separated references. Every section resolves at least one context. Collection Contexts provides a default only for sections lacking an explicit list. An explicit list replaces that default. Rules: none means no direct rules. Context rules apply to sections referencing that context, independently of section rules. Rule scope and conditions remain visible. Preserve the declared section order; context and rule definitions do not become sections. The canonical serializer may use defaults only where lossless.

Selection: all denotes a complete collection. Partial selections use comma-separated kind/name locators (bare section names are accepted input shorthand). Read output always marks selection; new authoring may omit it. A partial view cannot replace a collection, even with explicit replace intent. An update never deletes omitted items. Navigation/status output, including overview and unchanged acknowledgements, is not an editable definition. A mixed retrieval identifies each unchanged reference separately; extracting a single collection for writing must exclude unrelated status output.

## 3. Information payloads

Plain text starts after the metadata separator and ends before the next reserved structural heading or EOF. Canonical separators are one blank line between items and a final LF at EOF. Remove only the separator (two LF before the next structural heading, one LF at EOF) from the payload. For ordinary authoring without a final LF, EOF also terminates plain text. A canonical plain payload must not have leading/trailing whitespace that could be confused with structural separators, or literal reserved headings outside a Markdown fence. Use the explicit literal form for these cases.

Normal Markdown fences protect their contents from structural interpretation. Apply CommonMark fenced-code recognition; structural headings must be at column zero and not inside fences. An unclosed fence that would swallow subsequent structure is an error, not an implicit repair.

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

- A normal literal body defines or edits the item's information. Existing editable headings carry base revisions. A new heading has no revision and must not collide with an existing name.
- Same text as: exact-item-ref copies only a section or context's information, not associations or identity. Supply the target's associations independently. The source can be a section or context; the target must satisfy its own size limit.
- Reuse: exact-section-ref on a section creates or explicitly rebinds a section to an existing section's information, contexts and rules. It is mutually exclusive with Contexts, Rules and other body forms. Its source must be resolved for a self-contained read; the serializer may instead emit the equivalent resolved definition if round-trip identity is preserved.
- Keep text: true is update-only for an existing section or context with a valid base revision. It preserves its payload. Supplied association lists replace their respective lists; omitted lists preserve their previous associations. Collection defaults do not override omitted associations in this form.
- Already held: true is an exact revision stub. It is not a new definition, a payload deletion or permission to alter associations. On write, validate the stub and associations against the named revision. Use a pinned reuse reference to create new knowledge from existing knowledge instead.
- These body forms are mutually exclusive and do not carry a literal body. Reject cycles and unresolved references.

Short, unpinned associations follow the submitted local definition; pinned associations keep their exact historical target. On a partial update, editing a local shared context or rule must not implicitly rebind unselected sections or contexts. Explicitly submitted associations identify the intended changes; other bindings remain pinned to their previous definitions. Copy-on-write isolation across collections always applies. Historical dependencies that remain in use must remain resolvable. Read-only definitions may be omitted on write if their exact references are retained, or included unchanged; any modification is an error.

A full read with shared payloads emits a definition once and exact references or Same text as stubs as needed. A batch preserves each selection and collection boundary, and includes dependencies not already represented elsewhere once. References never resolve implicitly across collections. If an extracted collection refers to a definition in another selected collection, it remains an exact external reference.

## 5. Rules and schemas

The initial generic rule representation uses a fenced JSON object as the lossless payload, with readable field names and compact formatting. It is not necessary to send a schema definition on ordinary reads. A future schema-specific readable projection may be used only if lossless and reversible. No generic MUST/MUST NOT paraphrase may replace required semantics.

Proposed schema authoring convention:

- Schema: exact-rule-ref reuses the schema associated with an existing rule revision. In read output this may refer to the rule's own exact revision; it is a schema reference, not a recursive rule association.
- Schema: inline permits a new schema without adding a public entity or tool. Supply a fenced pmcp-schema JSON object followed by the fenced json rule payload. The schema must be self-contained (local JSON Schema references permitted; no remote resolution). The proposed initial dialect is JSON Schema 2020-12.
- Named preconfigured schema aliases may be supported, but are not needed for the baseline. The guides must not advertise an alias or field mapping that has not been defined.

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

A subsequent read uses the rule's exact revision in Schema and returns the JSON payload, not the schema block. Preserve the exact schema association and rule values. The proposed JSON payload serialization is deterministic compact JSON with sorted object keys, preserved array order and no insignificant whitespace. Reject duplicate keys and values that cannot be represented losslessly by the supported JSON implementation. The 2,048-byte rule limit applies to that serialization; schema payloads have no role-specific cap but remain subject to ordinary resource limits. This JSON canonicalization and dialect are draft decisions to validate before implementation. Rule validation checks structure, not obedience, and must not execute schema or rule content as code.

## 6. Write safety and acceptance

One write targets one named collection, with explicit operation and revisions as specified in README §6.5. A create must not carry editable base revisions from another collection. A replace requires complete collection intent and base revision; a partial marker is invalid. An update may combine additions, edits and explicit revision-pinned removals atomically. Reject a dependency edit, foreign base revision, missing context, unresolved stub, or ambiguous reference with a specific actionable error. Authorization applies to every referenced item and dependency.

The unchanged read-to-write no-op is the first acceptance test. Fixture scenarios are in tests/fixtures/contract-cases.md. No implementation tests have been executed.

Remaining contract work: precise search and error result grammar, schema-specific projections (if needed), transport status mapping, guide-delivery scope, revision retention and server-wide limits. No additional public operations are introduced.
