# PMCP Writing Guide — draft 1.9

Consult before writing. Search for reusable knowledge. A section presents a perspective; context grounds understanding; rules constrain within scope, subject to governing instructions and the authorized task.

## Write
Call write_knowledge with collection and operation:
- create: new collection; collisions fail.
- replace: complete collection with base revision.
- update: atomically add, edit and remove within one collection; omitted items stay unchanged.

Provide markdown for create/replace; markdown and/or remove for update. remove is a list of revision-pinned targets. For composition changes, provide the collection revision in its heading or base_revision (both must agree). Existing editable items need their base revisions; new items have none. Never copy a revision to a different identity.

## Format
```markdown
# Collection: authentication

## Context: oauth2

OAuth2 enables delegated authorization.

## Section: google-login
Contexts: oauth2

Use Google's authorization service.
```

Names use lowercase kebab-case. Contexts: and Rules: take comma-separated references. Every section needs context. Collection-level Contexts: supplies defaults; explicit section contexts replace them. Partial defaults affect only submitted sections. Rules: none clears direct rules, not inherited rules.

Use short names for submitted local definitions; use collection#section/name@revision, collection#context/name@revision or collection#rule/name@revision for exact reuse. Unpinned local associations follow submitted edits; pinned ones stay fixed. Do not implicitly rebind unselected knowledge.

## Rules
Use ## Rule: name and Schema: exact-rule-ref to reuse an existing rule's schema. Supply a fenced json object matching it. For a new schema use Schema: inline, then a fenced pmcp-schema JSON Schema object and a fenced json rule object. Schemas must be self-contained. Preserve every rule field; do not invent schema fields.

## Edits and reuse
Keep revisions on editable headings when editing. Selection: all means complete; never replace from a partial selection. Do not edit # Dependencies (read-only); retain exact references or explicitly define local alternatives. Submit one editable collection per call.

Use one body form:
- Literal information.
- Same text as: pinned-item-ref copies only information; define own associations.
- Reuse: pinned-section-ref reuses a whole section; no Contexts: or Rules: override.
- Already held: true denotes an existing exact revision; no new definition or edits.
- Keep text: true preserves an existing section/context payload in update; omitted association lists remain unchanged.

Labels in the last four forms replace the literal body. Keep text requires an item base revision, e.g.:
```markdown
# Collection: architecture

## Section: google-login@r5
Contexts: authentication#context/oauth2@r3
Keep text: true
```

## Payloads
Only reserved headings at their exact levels are structural: # Collection:, ## Section:, ## Context:, ## Rule:, # Dependencies (read-only). Place metadata beneath the heading, then a blank line and the payload. Ordinary Markdown headings and fenced code are information.

For literal reserved syntax or exact boundary whitespace, wrap the whole body in a tilde fence with info string pmcp-payload. Use a fence longer than any leading tilde run in the body; close with the same length. The final LF before the closing fence is a delimiter; add an extra LF to retain a trailing LF.

UTF-8 payload maxima: context 4,096 bytes; section 2,048; rule 2,048 in validated serialization. Structural markup is excluded. Keep items focused; do not truncate meaning.

## Results
Success returns changed references/revisions; unchanged writes do nothing. Shared edits are isolated and forks reported. A rejection publishes nothing; correct reported errors and inspect conflicts before retrying. Never silently overwrite or rebase.
