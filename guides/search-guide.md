# PMCP Search Guide — v1.1

Search without a guide. Discover collections first, or describe the knowledge and rules you need.

List collections: `{"kinds":["collection"]}`

Find knowledge: `{"query":"Google OAuth2 integration"}`

Find reusable contexts: `{"query":"OAuth2 fundamentals","kinds":["context"]}`

Find rules: `{"query":"OAuth2 security","kinds":["rule"],"scope":["security"]}`

Find usage: `{"where_used":"authentication#context/oauth2"}` finds uses across revisions; append @revision for exact uses.

limit sets page size (default 10, maximum 50). Continue with cursor alone, e.g. `{"cursor":"opaque-cursor"}`. Extra parameters must match the original search.

## Retrieve
Use the unpinned result reference for latest knowledge; add @revision to retrieve a specific version or reuse it in a write. Batch references in get_knowledge. overview:true lists collection sections, contexts and rules with excerpts and sizes. max_bytes bounds successful UTF-8 response bytes (default 16,384; range 1,024–65,536). Lower max_bytes for small contexts. Recovery, usage and acknowledgements show exact pinned references; omit @revision only to read latest. An oversized read lists alternatives; batch sizes may be smaller after deduplication.

Declare known only when the complete exact resolved text, including dependencies, is still verbatim available to you (current context or accessible retained copy). A remembered reference, summary, snippet or overview is insufficient. If uncertain, omit known and retrieve again.

Usage results identify affected items and revisions and provide direct associations where authorized. Use the supplied update snippet; consult write_guide before writing.
