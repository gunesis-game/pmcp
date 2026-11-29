# PMCP Writing Guide — draft 1.11

Consult before writing; skipping this step costs a full retry. Search for reusable knowledge. Sections present perspectives, contexts supply background, rules constrain within scope and governing instructions.

Call write_knowledge with operation and markdown. The collection heading names the target; do not repeat it as a parameter. One collection per call.

## 1. Create
operation: create. New names have no revision. Use lowercase kebab-case.

````markdown
# Collection: authentication

## Context: oauth2
Rules: require-pkce

OAuth2 enables delegated authorization.

## Section: google-login
Contexts: oauth2

Use Google's authorization service.

## Rule: require-pkce
Schema: default-v1

```json
{"condition":"Public OAuth2 clients","directive":"Use PKCE","severity":"required"}
```
````

Every section needs context. Rules are optional; default-v1 accepts condition, directive and severity (required or recommended).

## 2. Edit one section
operation: update. Copy the base item revision and edit its body. A stale collection heading alone does not block independent edits.

```markdown
# Collection: authentication@r8
Selection: section/google-login

## Section: google-login@r3
Contexts: authentication#context/oauth2@r2

Use the authorization code flow.
```

Update preserves omitted items. Keep existing associations when editing ordinary bodies by explicitly listing them; Rules: none clears direct rules. Context rules still apply. Replace requires a complete collection, current collection revision and operation: replace. Never replace from a partial read.

## 3. Add or remove sections
operation: update. New section names must be unique. Additions append, even if an unrelated collection revision changed.

```markdown
# Collection: authentication

## Section: github-login
Contexts: authentication#context/oauth2@r2

Use GitHub authorization.
```

Remove sections with remove: ["authentication#section/legacy@r3"]. Include the current collection revision in the Markdown heading, or if no Markdown is sent, supply collection: "authentication@r8". Removal unbinds sections, not shared knowledge. Adding, editing and removing together is atomic.

## 4. Update associations only
operation: update. Usage results provide a ready-to-edit snippet.

```markdown
# Collection: authentication

## Section: google-login@r3
Contexts: authentication#context/oauth2@r4
Keep text: true
```

Keep text preserves existing information; omitted association lists stay unchanged. Use comma-separated references. Use short names for submitted local definitions; pin external or omitted definitions as collection#kind/name@revision. A pinned reference stays fixed. Collection-level Contexts supplies defaults; explicit section lists replace defaults.

## Other forms
Reuse: pinned-section-ref copies complete section knowledge; no association overrides. Same text as: pinned-item-ref copies information only; specify associations. Already held: true preserves an exact existing definition. None of these forms has a literal body. Do not edit read-only dependencies or paste navigation/status blocks. Never copy a base revision to another identity.

Rules may use Schema: pinned-rule-ref to reuse a schema, or Schema: inline with a fenced pmcp-schema JSON Schema followed by fenced json. Preserve all fields.

Use reserved headings # Collection:, ## Section:, ## Context:, ## Rule:, # Dependencies (read-only). Put metadata below the heading and separate the body with a blank line. Ordinary Markdown headings and code fences are content. For literal reserved syntax or exact boundary whitespace, use a tilde fence with info string pmcp-payload, longer than any leading tilde run in the body. The LF before its closing fence is a delimiter; add an extra LF to retain a trailing LF.

UTF-8 payload limits: context 4,096; section 2,048; rule 2,048 (validated JSON). Metadata excluded. Keep items focused.

Rejections publish nothing. Correct errors and review conflicts before retrying. Never silently overwrite or rebase.
