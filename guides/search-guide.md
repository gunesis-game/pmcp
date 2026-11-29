# PMCP Search Guide — draft 1.9

Search for relevant knowledge and rules, or existing knowledge to reuse. No guide is required for search or retrieval.

## Search
Call search_knowledge with one or more criteria:
- query: plain-language description.
- kinds: array of collection, section, context or rule.
- scope: array of collection names.
- where_used: exact public reference whose usage you want to find.
- limit: requested page size.
- cursor: continue a previous search; send it alone, without other parameters.

Examples:
```json
{"query":"Google OAuth2 integration"}
{"query":"OAuth2 fundamentals","kinds":["context"]}
{"query":"OAuth2 security","kinds":["rule"],"scope":["security"]}
{"where_used":"authentication#context/oauth2@r2"}
```

A continuation cursor is also sufficient.

## Use results
Pass revisioned result references directly to get_knowledge. Batch related references; use overview:true for navigation or max_bytes to bound retrieval. Resolved sizes include dependencies; batch sizes may be smaller after deduplication. An oversized read lists smaller alternatives.

Use known only for exact revisions whose complete resolved knowledge you hold. A matching requested item may return unchanged; known dependencies may appear as stubs. Search snippets and overviews do not count.

Usage results identify affected sections or contexts, base revisions and association lists. Use them to plan explicit association updates. Consult write_guide before writing.

Apply rules within their declared scope, subject to your governing instructions and authorized task.
