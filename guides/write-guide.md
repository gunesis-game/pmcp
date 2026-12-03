# PMCP Writing Guide — v1.1

Consult before writing. Fetch again if instructions are no longer available. Search for reuse. Sections present perspectives; contexts supply background; rules are author-asserted constraints.

Call write_knowledge with operation and markdown. The heading names the sole target; no need to repeat it.

## 1. Create
operation: create. New names have no revision. Use lowercase kebab-case.

```markdown
# Collection: authentication

## Context: oauth2
Rules: require-pkce

OAuth2 enables delegated authorization.

## Section: google-login
Contexts: oauth2

Use Google's authorization service.

## Rule: require-pkce
Schema: default-v1
Severity: required
Condition: Public OAuth2 clients

Use PKCE.
```

Every section needs context. Rules are optional; default-v1 uses Severity (required or recommended), Condition (one line) and the directive as body.

## 2. Edit one section
operation: update. Copy the base item revision and edit its body. A stale collection heading alone does not block independent edits.

```markdown
# Collection: authentication@r8

## Section: google-login@r3

Use the authorization code flow.
```

Update preserves omitted items AND omitted association lists. Explicit lists replace; Rules: none clears direct rules, not inherited rules. Replace requires Selection: all, current collection revision and explicit pinned remove entries for every omitted existing section. Omitted association lists on existing items stay unchanged in replace too. Selection is informational on update.

## 3. Add or remove sections
operation: update. New section names must be unique. Additions append, even if an unrelated collection revision changed.

```markdown
# Collection: authentication

## Section: github-login
Contexts: oauth2

Use GitHub authorization.
```

Remove sections with remove: ["authentication#section/legacy@r3"]. Include the current collection revision in the Markdown heading, or if no Markdown is sent, supply collection: "authentication@r8". Removal unbinds sections, not shared knowledge. A collection may have zero sections: create with just its collection heading, or explicitly remove its final section using the same revision safeguards. Published revisions and dependencies are retained; no automatic garbage collection. Exact pins identify stored knowledge, not verified authorship or trust. Adding, editing and removing together is atomic.

## 4. Update associations only
operation: update. Usage results provide a ready-to-edit snippet.

```markdown
# Collection: authentication

## Section: google-login@r3
Contexts: oauth2, google-specifics
Keep text: true
```

Assume both contexts exist and oauth2 is current. Keep text preserves information. Lists are comma-separated. A short name resolves to the submitted or current local definition. If this would change an existing binding without a submitted definition, PMCP reports both revisions; choose an explicit pin. Omit a list to preserve it. Bare public references read latest; @revision is exact. Pin historical or external targets (oauth2@r2 or security#rule/pkce@r1). Unselected bindings stay unchanged; forks suggest rebinds.

One surrounding Markdown fence is accepted. Do not edit read-only dependencies or paste navigation/status blocks. Never copy a base revision to another identity. An unchanged resubmitted definition is not an edit.

## Advanced (rarely needed)
Reuse: pinned-section-ref copies complete section knowledge; no overrides. Same text as: pinned-item-ref copies information only. These forms omit the body.

For custom rules, Schema: pinned-rule-ref reuses a schema; Schema: inline accepts fenced pmcp-schema JSON Schema then fenced json. Default-v1 also accepts fenced JSON when the readable form cannot preserve values.

Put labels below headings, then a blank line and body. Other headings and fences are content. For literal reserved syntax or exact boundary whitespace, use a tilde fence with info string pmcp-payload, longer than any leading tilde run in the body. The LF before its closing fence is a delimiter; add an extra LF to retain a trailing LF.

UTF-8 payload limits: context 4,096; section 2,048; rule 2,048 (validated JSON). Metadata excluded. Keep items focused.

Rejections publish nothing. Correct errors and review conflicts before retrying.
