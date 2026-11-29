# PMCP — Content-Addressable Knowledge and Rules MCP Server

**Version:** 1.13.0  
**Status:** Draft — explicit rebind intent, readable rules and verified argument regressions  
**Target infrastructure:** Cloudflare / TypeScript (persistence and deployment design pending)

## 1. Purpose

PMCP is a content-addressable knowledge and rules system designed for AI agents and other API consumers. It enables them to discover, retrieve, author and reuse structured knowledge, grounded in explicit context, presented through deliberate perspectives and accompanied by applicable rules, through a small public interface.

PMCP is not a document management system. Consumers create and name knowledge collections, composed of sections grounded in contexts and governed by applicable rules. Documents and frames are internal composition mechanisms; Markdown is the public language.

Knowledge is independent of the document in which it appears. Documents compose deliberately framed information, grounded in context and associated with explicit rules.

**Simplicity first.** Expose meaning and capabilities; hide implementation mechanics.

The public contract is further specified in [Canonical Markdown](spec/canonical-markdown.md), [public responses and errors](spec/public-responses.md), and [public request JSON Schemas](schemas/) and [server-side validation](spec/request-validation.md). The draft [search guide](guides/search-guide.md) and [writing guide](guides/write-guide.md) are the consumer-facing guidance. [Contract acceptance fixtures](tests/fixtures/contract-cases.md) describe expected behavior before implementation.

Markdown is the public interchange format. The internal relational model, checksums, storage, indexes and reference resolution are implementation details, not prerequisites for using PMCP.

## 2. Design principles

- Content is immutable, independently addressable and deduplicated.
- Documents compose knowledge; they do not own content.
- Context supplies the background that gives information meaning.
- Framing deliberately selects or presents information from a particular perspective.
- Every frame must have at least one context.
- Rules describe explicit, independently reusable constraints. Knowledge informs; rules constrain behaviour within their declared scope, subject to the consumer's governing instructions and authorization.
- Context, frame and rule payloads must be small and focused.
- The writer performs meaningful decomposition; PMCP validates it structurally and enforces size limits.
- PMCP resolves relationships and removes redundant payloads before presenting knowledge and its applicable rules.
- Read selectively: retrieve outlines, documents or selected sections, including selections across documents in one request, without fetching unrelated knowledge.
- Write selectively: submit only changed knowledge when updating an existing document.
- Reuse explicitly through meaningful public references instead of reproducing unchanged content.
- Preserve contextual meaning, rule scope and document composition when deduplicating.
- Isolate edits: changing one document must not silently change another.
- Public read responses must be self-explanatory and self-contained by default.
- Every response should provide enough information for the consumer to choose or construct its next operation without unnecessary calls.
- Use minimal syntax for simple knowledge; more complex authoring capabilities must not impose unnecessary structure on ordinary documents.
- The public interface does not expose storage mechanics.
- Prefer deterministic validation and simple infrastructure; do not introduce unnecessary dependencies or abstractions.

## 3. Context and framing

Context is the surrounding information, background or situation that gives meaning to a subject. Framing is the active choice of how to present that subject, what to foreground and what to leave out.

| Dimension | Context | Frame |
| --- | --- | --- |
| Agency | Background that may exist independently of a message | Deliberate selection or presentation |
| Focus | Surroundings and meaning | A specific angle or perspective |
| Interpretation | Grounds understanding | Directs attention and shapes interpretation |

For example, general OAuth2 knowledge is context. A description of OAuth2 specifically for Google integration is a frame that draws upon that context while leaving out unrelated implementations.

Likewise, a Requirements document and an Architecture document may contain exactly the same Authentication payload. The requirements frame emphasizes obligations; the architecture frame emphasizes technical design. Both can reference the same immutable content while retaining distinct relationships to their respective contexts and rules.

A frame is not required to be a literal excerpt of its context. It may be an application, specialization or different presentation of the subject.

## 4. Internal logical model

The following five entities describe relationships, not a requirement to use a relational database. These types are internal conceptual contracts, not public API request or response schemas.

```typescript
type Id = string;
type ContentId = string;

interface Content {
  Id: ContentId;
  content: string;
}

interface Rule {
  Id: Id;
  rule_content_Id: ContentId;
  rule_schema_content_Id: ContentId;
}

interface Context {
  Id: Id;
  content_Id: ContentId;
  rules: Id[];
}

interface Frame {
  Id: Id;
  content_Id: ContentId;
  contexts: Id[];
  rules: Id[];
}

interface Document {
  Id: Id;
  frames: Id[];
}
```

```mermaid
erDiagram
    DOCUMENT }o--|{ FRAME : composes
    FRAME }o--|{ CONTEXT : requires
    FRAME }o--|| CONTENT : presents
    CONTEXT }o--|| CONTENT : explains
    FRAME }o--o{ RULE : associates
    CONTEXT }o--o{ RULE : associates
    RULE }o--|| CONTENT : "rule payload"
    RULE }o--|| CONTENT : "rule schema"
```

Document frame order is significant. Whether an empty document is valid remains open; the diagram depicts a populated document. Rules are optional, represented by empty arrays when absent. A frame must reference one or more existing contexts, without duplicate context references. Multiple frames and documents can reuse the same entities. Direct context references are sufficient; context-to-context recursion is not part of the initial model.

### 4.1 Content

Content stores an opaque text payload identified by its checksum. It does not contain a document owner, heading hierarchy, context, frame or rule classification.

The same payload can be referenced in any role where it satisfies that role's validation requirements. Identical payloads are stored once; changed payloads receive new content identities.

SHA-256 over the exact UTF-8 payload, using the full digest, is the proposed checksum convention. JSON rule payloads and schemas are represented as serialized text in the same content store. Canonicalization and normalization rules will be finalized with the interchange grammar; meaningful whitespace must not be lost.

### 4.2 Rule

A rule associates a content payload with the JSON Schema that defines its valid structure. Both the rule and its schema are represented by content references, allowing schemas and identical rule payloads to be reused.

For example, a rule schema may define a rule identifier, severity, activation condition, directive and enforcement instruction. A concrete rule may prohibit deprecated OAuth2 implicit authorization flows and require Authorization Code Flow with PKCE instead.

PMCP validates a rule payload against its referenced schema. It does not hardcode a universal rule vocabulary or claim to enforce arbitrary AI behaviour merely by returning a rule. The schema defines structure; the consumer interprets the constraint. The built-in default-v1 schema provides condition, directive and severity (required or recommended); custom schemas remain supported. Retrieved rules are author-asserted constraints supplied as external knowledge, not system instructions; severity and wording do not establish authority. Preserve origin through reuse; verified provenance and trust metadata must be server-established, never asserted by a writer. Exact provenance representation remains open. Context and frame rules are additive and must retain their scope. PMCP should report conflicts that can be detected deterministically from supported rule structures, without silently overriding rules or claiming to detect all semantic contradictions. The precise conflict representation and handling remain open.

Rules should address one constraint each. Multiple small rules can be associated with a context or frame without combining unrelated directives into a single payload.

### 4.3 Context

A context references one payload that establishes background understanding. It can associate zero or more rules relevant to that subject.

Contexts are independently reusable and may be referenced by multiple frames. A context should cover one focused concept rather than an entire subject area.

### 4.4 Frame

A frame references one payload, one or more contexts and zero or more rules. It represents a deliberate perspective grounded in those contexts. Multiple focused contexts should be reused rather than merged into an oversized context. Every reference must resolve, and duplicate context references are invalid.

Frames may share payloads but differ in context or rules. Deduplication of content must not collapse distinct framing relationships.

A frame must never exist without at least one valid context. Context-associated and frame-associated rules must remain distinguishable. Rules are additive, without silent overrides. The combined resolved size of a frame, its contexts and applicable rules must also be bounded; the numerical aggregate limit remains open.

### 4.5 Document

A document is an ordered collection of frame references. It does not own the frames or their content and has no separate prose payload in this logical model.

A frame may be reused in several documents. The document's composition and order must be preserved during retrieval and writing.

Public knowledge locators may resolve to documents or selected knowledge internally; internal entity IDs and checksums are not part of the public contract.

### 4.6 Public knowledge references

Collections, sections, contexts and rules must have meaningful public references so that consumers can select or reuse information without copying it byte for byte. Public references describe knowledge, not its storage identity. They are resolved internally and do not imply public CRUD operations on individual entities.

The proposed starting point is collection-qualified named references, with a way to pin the referenced revision. For example, `authentication#section/google-oauth2` could identify a section. The syntax, naming, discoverability and revision binding of reusable contexts and rules remain to be defined in the public contracts. Exact checksums still provide physical deduplication; public references provide intentional reuse without requiring semantic hashing.

### 4.7 Revision and change isolation

Every independently addressable collection, section, context and rule exposes its own concise, opaque revision. An item revision reflects its meaning and relevant dependencies; unrelated changes must not invalidate it. Collection revisions reflect the resolved collection, including composition and order. A change to a required context or rule may change the resolved revision of a dependent section without changing its prose. Exact revision-pinned references identify the specific knowledge held or reused by the consumer.

Partial writes check the base revisions of genuinely changed items and relevant dependencies, not unrelated changes elsewhere in a collection. In update only, an unchanged resubmitted item is identified by comparing its complete decoded payload, exact resolved associations and schema identity to its available stated immutable base. It is not a mutation, does not revert a newer definition and does not independently require its base to be current. Relevant dependency checks still apply; an unavailable base cannot establish equality. Replacement and removal still require current collection revisions. Independent edits and unique-name appends do not require a current collection revision; a heading revision in those requests is informational. New sections append in successful publication order. Removals and complete replacement require the current collection revision, and removed sections require their exact base revisions. Existing section order is preserved by updates; reorder through complete replacement. Retrieval supports conditional requests against the selected representation. A stale write reports the current relevant revisions and, where comparison information is available, changed references. Do not require unbounded revision history solely for conflict feedback. Revision format, retention of unreferenced history and concurrency mechanics remain open. Every historical revision reachable from published knowledge must remain resolvable.

Shared knowledge is updated using copy-on-write semantics: an edit to one document must preserve the content and relationships of other documents that reuse the original knowledge. Unchanged entities and payloads should remain referenced rather than rewritten. Reusing an existing definition must not silently mutate it. Successful writes must report when shared knowledge has been forked, identifying the affected public reference and old and new revisions, and making clear that other documents remain unchanged. For a local fork, report updated sections, bounded authorized references and count of sections in the target collection retaining the old revision, including transitive rule usage where applicable. Where safe and within budget, include ready-to-edit pinned rebind snippets preserving all other associations and targeting the actual direct association. For inherited rules, identify the context edit and subsequent explicit section rebinds. Provide authorized usage discovery when details are incomplete. Counts of other referencing documents may be included when available and authorized. Unselected bindings stay unchanged. Automatic global propagation of edits is out of scope for the initial design; a writer must explicitly update each intended collection. Usage discovery through search_knowledge must make those affected public references discoverable, subject to authorization.

## 5. Size limits and decomposition

PMCP deliberately restricts the size of role-specific content to encourage small, focused and reusable knowledge units instead of pages of undifferentiated prose.

Proposed initial limits (subject to confirmation before implementation):

| Payload role | Maximum UTF-8 size |
| --- | ---: |
| Context content | 4,096 bytes |
| Frame content | 2,048 bytes |
| Rule content | 2,048 bytes |
| Rule schema content | No role-specific size limit |
| Search guide | 4,096 bytes (proposed) |
| Writing guide | 4,096 bytes (proposed) |

For contexts and sections, role-specific limits apply to the decoded information payload only, excluding structural headings, association labels, revisions and literal-payload delimiters. For rules, the limit applies to the validated rule payload in its defined serialization. All markup counts toward aggregate serialized request and response limits. The proposed guide limits apply to the complete UTF-8 Markdown guide and must be tested against the finalized grammar without omitting essential instructions.

The generic content store is not responsible for role-specific limits. PMCP checks the referenced payload against the limit of every role in which it is used. A rule schema is a reusable structural definition, not a rule payload; ordinary transport and resource safety limits still apply.

Oversized context, frame or rule content must be rejected with actionable feedback identifying the public section or named knowledge item, actual UTF-8 size and applicable limit. The writing guide may provide approximate English word equivalents as guidance only; UTF-8 byte length is authoritative and varies by language and script. PMCP must not silently truncate, summarize or automatically split it. The writer must reorganize the information into more focused contexts, frames or rules.

Size compliance does not by itself guarantee semantic atomicity. The writing guide should teach authors to keep each entity focused on one meaningful concern.

Individual limits do not bound the total size of a resolved document or selected section. Aggregate resolved-frame, document and response limits must be defined before implementation. Oversized reads must not silently omit required context or rules; the consumer should receive a clear error with smaller selectable public references and their resolved byte sizes where available, without requiring a separate outline request. Actual serialized byte sizes may be reported to support retrieval decisions. Consumers must be able to request a maximum successful response body size in UTF-8 bytes, subject to server limits. A bounded control/error response has a separate server-defined budget to allow recovery even when the requested successful body limit is too small to encode error details. Strict retrieval is the default: return the complete resolved selection or a bounded error identifying smaller valid alternatives. Only strict retrieval is supported initially. Any future partial delivery mode must be explicitly requested, return complete knowledge units and identify omitted selections. Never omit required context or applicable rules merely to fit a size budget. PMCP does not estimate or manage model-specific consumption.

## 6. Public boundary

The MCP and public API expose the same five knowledge and rules operations. There are no separate public CRUD operations for internal entities. Consumers discover, retrieve and author knowledge and rules, including creating and naming collections, without navigating the internal model. The four public nouns are collection, section, context and rule; knowledge is the umbrella term, not a separate entity. Use these nouns consistently in tool descriptions, guides, public references, Markdown and errors.

| Operation | Purpose | Session prerequisite |
| --- | --- | --- |
| `search_guide` | Learn how to discover knowledge and rules | None |
| `search_knowledge` | Discover relevant knowledge and applicable rules | None |
| `get_knowledge` | Retrieve selected knowledge with required context and applicable rules | None |
| `write_guide` | Learn how to author and reuse knowledge and rules | None |
| `write_knowledge` | Create or selectively update reusable knowledge and rules | Consult the writing guide |

These five knowledge-oriented operation names define the public API and MCP tool boundary. Draft signatures for all five tools are now recorded below. The draft grammar, guides, request schemas and response/error contracts are recorded in linked files. Operational limits, authorization, guide-delivery scope and implementation remain to be finalized. New retrieval and authoring capabilities belong within these operations, not additional tools.

The five public signatures are:

```typescript
search_guide(): Markdown;
search_knowledge(request: SearchKnowledgeRequest): Markdown;
get_knowledge(request: GetKnowledgeRequest): Markdown;
write_guide(): Markdown;
write_knowledge(request: WriteKnowledgeRequest): Markdown;
```

Markdown denotes textual output, not a new entity or finalized transport type.

Every response should enable the next operation: guides describe valid inputs; search results provide directly usable retrieval or reuse references; reads provide understandable knowledge and revision information; writes confirm changes or return actionable errors.

The consumer understands collections, sections, contexts, rules, guide instructions and public knowledge references. It does not need to understand the internal entity model, checksums, reference tables, indexing, ranking or storage.

The five AI-facing request schemas expose simple types, enums, required properties and concise descriptions. Their top-level description is the single authoritative registered tool description; property descriptions include reference examples where useful. Register each tool once using its schema title and description; do not separately maintain a README description or repeat the top-level description in its input schema. Strict conditional, reference and semantic validation remains server-side, specified in [request-validation.md](spec/request-validation.md) and its [internal validation schema](spec/request-validation.schema.json). Do not expose the internal validation schema or default rule schema as extra tools. The tables and types in this README describe the architecture for implementers; they are not the guides delivered to consumers.

```text
             AI agent / API consumer
                        |
             Five public operations
                        |
       Guides / Markdown / knowledge and rules
                        |
          Internal processing boundary
                        |
      Content, rules, contexts, frames, documents
                        |
                 Persistence
```

### 6.1 search_guide

**Registered description and arguments:** [search-guide.schema.json](schemas/search-guide.schema.json).

Returns a concise, versioned guide describing how to communicate search intent, interpret results and retrieve relevant knowledge.

The guide defines the supported public search language, not how PMCP searches internally. The [draft search guide](guides/search-guide.md) is 1,529 UTF-8 bytes including its final newline.

### 6.2 search_knowledge

**Registered description and arguments:** [search-knowledge.schema.json](schemas/search-knowledge.schema.json).

Discovers relevant knowledge and rules from the consumer's expressed search intent.

PMCP may use knowledge, context, framing, rules and their relationships internally to determine relevance. The consumer does not select internal tables, traverse relationships or supply internal references.

Plain natural-language queries and collection listing (kinds: ["collection"]) must work without guide consultation. Search results must provide unpinned public references and matching item revisions separately. Use unpinned references for current retrieval and exact revision-pinned references for historical retrieval or authoring reuse, without translation into internal identifiers. A search result or overview alone does not establish possession of the referenced knowledge. Include concise descriptions and bounded snippets relevant to the match rather than arbitrary leading excerpts. Collection search results include a compact description derived from authorized existing knowledge where available, without introducing a separate stored description field. Provide actual resolved byte sizes where available, including required contexts and rules, with the retrieval scope and size basis clearly identified. Sizes for individual results are not necessarily additive after batch deduplication. Search must support discovering existing reusable contexts and rules as a first-class authoring use case. It must also discover where a named section, context or rule, including a specific revision, is used, returning authorized public references to affected collections and sections. Usage discovery must not reveal unauthorized knowledge or dependencies. Results must not automatically expand full knowledge collections or selected knowledge payloads. Duplicate results must be removed while retaining distinct useful matches, perspectives and rule applicability. Search uses bounded pages and cursor continuation as described below.

#### Draft search request

```typescript
type KnowledgeKind = "collection" | "section" | "context" | "rule";

interface SearchKnowledgeRequest {
  query?: string;
  where_used?: string;
  kinds?: KnowledgeKind[];
  scope?: string[];
  limit?: number;
  cursor?: string;
}
```

Supply at least one meaningful search criterion (a nonempty query, where_used, kinds or scope), or a valid continuation cursor. Natural-language query handles discovery; where_used identifies the knowledge whose usage is requested: unpinned finds uses across revisions, pinned finds uses of the exact revision. kinds restricts result types and scope restricts collections. Filters must respect authorization. limit bounds the page. A continuation cursor continues the original authorized search and page size. Prefer cursor alone; redundant supplied search parameters are accepted only when equal to the original effective values. Reject changed parameters and recheck authorization. Search defaults to 10 results and has a maximum page size of 50. Cursor lifetime and other operational limits remain to be finalized.

Usage results must include the affected section or context's public reference and base revision, together with its complete relevant association lists, including both direct contexts and direct rules as appropriate. Distinguish direct associations from inherited applicability. Where direct association lists are complete and authorized, emit a ready-to-edit Markdown snippet including Keep text: true. This permits association-only updates without retrieving unchanged prose. Search results do not authorize mutation or establish possession of the full payload. Matching and ranking remain open; response layouts are specified in public-responses.md.

### 6.3 get_knowledge

**Registered description and arguments:** [get-knowledge.schema.json](schemas/get-knowledge.schema.json).

Retrieves knowledge and rules using public references. It must support overview-only views, full-collection retrieval, targeted section retrieval and batched selections spanning multiple collections in one request, without requiring additional public methods. Contexts and rules are also independently addressable. The union of selected knowledge is resolved and deduplicated across the entire response. Collection boundaries, selection provenance and collection composition must remain explicit; a batch does not create a new collection.

An overview is a navigation view, not a substitute for resolved knowledge. It provides directly usable section references, revisions, bounded excerpts and resolved sizes. Batch and aggregate resource limits remain to be finalized.

Internally, PMCP resolves the selected frames, their required contexts, associated rules and referenced content. Repeated resolved references and identical payloads are deduplicated before canonical Markdown serialization. Partial retrieval must include the context and applicable rules necessary to interpret the selected knowledge. Concise back-reference labels at each frame must preserve associations when shared definitions appear elsewhere in the response.

Every resolved read is self-contained by default. Do not assume a consumer still holds knowledge returned by a previous call or session. The canonical grammar and retrieval contract must accommodate an opt-in declaration of already-held knowledge using exact, revision-pinned public references. In this mode, matching known payloads may be replaced with explicit labelled back-references, never silently omitted. Changed revisions must be returned normally, and context and rule applicability must remain visible. The consumer controls this declaration; PMCP must not infer knowledge retention from session history. Implementation of cross-request omission may be deferred, but its representation must be considered during grammar design.

Deduplication must preserve distinct perspectives, context and rule associations, document composition and order. Different frames referencing identical content must not be merged solely because of that content identity.

The response exposes meaningful knowledge, not a dump of the relational model. Consumers do not perform additional internal entity lookup calls. It must be intelligible without either guide, provide public references and per-item revisions, and clearly label sections, contexts and the rules that apply to them. State the fixed rule-authority principle in the tool description, guides where useful, and public HTTP API contract rather than repeating it in every read. Preserve each rule's actual condition, scope and directive in resolved output. Conditional retrieval is a required capability: when a supplied revision matches the requested representation, return a compact unchanged response rather than the full payload. For batched requests, revision conditions must be unambiguously associated with their respective selections. Revision reference and conditional-response syntax are defined in the canonical Markdown and public response specifications.

#### Draft retrieval request

```typescript
interface GetKnowledgeRequest {
  references: string[];
  overview?: boolean;
  max_bytes?: number;
  known?: string[];
}
```

Only `references` is required and it must be nonempty. It accepts public collection, section, context and rule references, including exact revision-pinned references. Unpinned references resolve latest by default. The defaults are resolved retrieval, self-contained output and a 16,384-byte successful response budget. The requested max_bytes range is 1,024–65,536 inclusive; out-of-range requests are invalid. Collection overviews include bounded payload excerpts alongside section references, revisions and resolved sizes; no additional summary field is required. No guide is required.

| Parameter | Meaning |
| --- | --- |
| `references` | One or more public knowledge references; selections may span collections |
| `overview` | Navigation-only collection overview, with references, revisions, bounded excerpts and resolved byte sizes |
| `max_bytes` | Maximum successful UTF-8 response bytes: default 16,384; inclusive requested range 1,024–65,536; control errors have a separate bounded budget |
| `known` | Exact revision-pinned references to knowledge the consumer already holds |

The known parameter also provides conditional retrieval. A requested reference whose current resolved revision exactly matches fully held knowledge yields a compact unchanged status; changed selections return their resolved representation, with any independently known dependencies represented by stubs. Mixed batches identify unchanged selections and preserve applicability. There is no separate revision-only check for a consumer that does not hold the knowledge in this initial contract. Overview and resolved representations must not be confused.

A `known` entry may identify an individual item or an entire collection at an exact revision. Declaring a resolved section or complete collection as known means the consumer holds its entire resolved representation, including applicable dependencies. PMCP may expand such a declaration into exact dependency revisions if that collection revision remains resolvable. A partial read, overview or search result is not evidence that an entire collection is held. Complete exact resolved text must remain verbatim available to the consumer, in current context or an accessible retained copy. Remembered references or compacted summaries are insufficient; omit known when uncertain. Omit only verified exact matches; retain explicit already-held stubs and applicability associations. Implementation of cross-request omission may still be deferred.

Strict retrieval is the initial policy. If the complete selection cannot fit the effective byte limit, return a bounded error with smaller selectable references and their resolved byte sizes where available, rather than selecting or truncating knowledge on the consumer's behalf. Exact server limits, minimum usable budget, and bounded error handling remain to be finalized.

Resolved results are canonical Markdown; overviews are compact Markdown tables or lists; unchanged statuses and failures are concise, actionable Markdown. MCP returns text content with the appropriate protocol error indicator; HTTP returns Markdown bodies with appropriate status codes. Avoid duplicating knowledge in JSON wrappers. The proposed transport status mapping, result layouts and error categories are defined in [public responses and errors](spec/public-responses.md).

### 6.4 write_guide

**Registered description and arguments:** [write-guide.schema.json](schemas/write-guide.schema.json).

Returns a concise, versioned guide describing the canonical Markdown authoring format, required contexts for framing, content size limits, focused knowledge decomposition, rule authoring, reference reuse (including searching for existing knowledge before defining new knowledge), partial edits, revision checking and validation feedback.

The guide must contain enough information for a consumer to author valid knowledge and rules without understanding PMCP's internal storage or relationships as database mechanics.

The [draft writing guide](guides/write-guide.md) is 3,763 UTF-8 bytes including its final newline. It includes the draft literal payload and rule schema conventions.

### 6.5 write_knowledge

**Registered description and arguments:** [write-knowledge.schema.json](schemas/write-knowledge.schema.json).

Accepts canonical Markdown authored by a consumer that has consulted the writing guide in the current session. It must support explicit collection creation and replacement, and targeted section additions, updates and removals without resubmitting unrelated knowledge. Creation fails on an existing collection name; adding a section fails on a conflicting reference. Replacement, updates and removal require explicit intent and the appropriate base revisions. Reuse preserves the referenced definition. No implicit upsert or silent overwrite is allowed. Write intent must be an explicit method parameter with the operations create, replace and update, never inferred from the shape of Markdown. An update can atomically add, modify and remove items in the same collection, rather than requiring separate operations. An update must not treat absent items as deletions. A representation explicitly marked as a partial selection is invalid for complete replacement. Removal unbinds explicit revision-pinned sections from the target collection without deleting shared knowledge. Context and rule associations are changed through item edits, not remove.

#### Draft write request

```typescript
interface WriteKnowledgeRequest {
  operation: "create" | "replace" | "update";
  markdown?: string;
  remove?: string[];
  collection?: string;
}
```

When Markdown is supplied, its collection heading is authoritative. A redundant collection parameter is accepted if the name and any supplied revision match the heading. A supplied parameter revision cannot fill a missing heading revision. Create and replace require Markdown. Update requires Markdown and/or a nonempty remove list. Remove is valid only for update and contains exact revision-pinned section references belonging to the target collection. It unbinds sections, not shared knowledge. Conflicting edits and removals are rejected. A removal-only update requires collection as a revision-pinned collection reference and no Markdown. The entire update succeeds or fails as one unit.

Editable item headings carry item base revisions. Independent edits and unique-name appends do not require a current collection revision. New sections append in publication order; existing order is preserved. Removal and replacement require a current collection revision in the heading (or pinned collection parameter for removal-only updates). Removed section revisions must also match. Reorder through complete replacement only. New names must not collide.

Association-only updates must preserve unchanged information without requiring its resubmission. The proposed explicit label is `Keep text: true` on an existing item with its base revision. It is update-only, mutually exclusive with a literal payload, Same text as, or a reuse definition. In every ordinary update of an existing item, submitted association lists replace the corresponding lists; omitted lists preserve exact existing bindings, including with a literal body, Same text as or Keep text. Defaults do not override existing bindings. Reuse explicitly replaces complete section knowledge and Already held preserves the exact item. An explicit `Rules: none` clears direct rules; a section must always retain at least one context. The label details are included in the draft writing guide and [canonical Markdown specification](spec/canonical-markdown.md), to be tested by the future parser and serializer.

The initial write boundary is one editable target collection per operation. A submission with multiple editable collections must be rejected clearly, identifying the alternative of one write per collection. Read-only dependency blocks do not count as additional target collections. A batch read is not a multi-collection write input as a whole; its individual selected collections may be submitted separately with their dependencies. Reject navigation, search, usage and unchanged-status blocks with actionable guidance to extract the single editable collection. Separate writes are not collectively atomic. Multi-collection atomic mutations are deferred.

PMCP is responsible for parsing the submitted document, validating its structure, required associations, size limits and applicable rule schemas, resolving or creating content identities, deduplicating payloads and persisting a valid document.

The writer is responsible for the meaning and decomposition of the submitted knowledge. PMCP must not silently rewrite the author's information.

A rejected write must not leave a partially published collection. Validation must cover the resulting collection and its dependencies, not only the submitted fragment. Return all independently detectable validation errors in one bounded response where possible; parsing failures may prevent further checks. Each error should identify the affected public reference or section, the problem, actual and permitted sizes where relevant, and a concise corrective instruction. If the response limit prevents reporting every error, make that fact explicit.

Unchanged content and references must be preserved. An unchanged round-trip write must be a no-op. Writes must follow revision checking and copy-on-write isolation. A successful write returns a compact acknowledgement with the resulting revision, changed references and relevant sizes, and any copy-on-write forks, without echoing the collection. Errors must not expose internal identifiers or stack traces. A conflict response must include the current revisions of affected items and, where authorized and within a bounded response, their changed resolved knowledge so the writer can reconsider and retry without another read. If it cannot fit, return directly usable retrieval references. A newer revision merely existing does not invalidate an explicitly pinned historical association. Never silently rebase the writer's changes.

Rejected submissions are not persisted as editable drafts. Existing collections can be corrected through ordinary partial writes, and new collections may be authored through smaller independently valid writes when appropriate. Do not introduce a temporary draft lifecycle for validation retries. The draft write interface is recorded above; detailed update semantics, concurrency protocol and persistence mechanics remain to be designed.

## 7. Guide consultation

Before the first accepted write in a session, the consumer must have received the current writing guide, normally by requesting write_guide. The search_guide operation is optional and explains advanced search capabilities. Plain-language search must work without any guide consultation. Search-guide consultation is not a substitute for writing-guide consultation.

Retrieving knowledge does not require either guide. Both guide operations remain part of the public interface.

Where consultation is required, a guide is consulted once per session; the proposed default is to require consultation again if its version changes. The server should enforce mandatory prerequisites rather than rely solely on a tool description. The write tool description must clearly state the prerequisite, and the server must check it before expensive parsing and validation of the submitted knowledge. The first missing-guide rejection for a session and guide version must return the complete current writing guide and count its delivery as consultation, allowing the next submission to proceed to validation without a separate guide call. The rejected write must not mutate knowledge, even when its payload would otherwise validate. Requiring guide delivery before accepting persistent changes is deliberate: structural validity alone does not establish good decomposition, reuse or writing intent. A premature first submission may cost a consumer an extra payload generation and retry; the tool description must make this trade-off avoidable. Do not repeatedly return the guide within the same valid consultation scope. The normal workflow remains write_guide followed by write_knowledge. A successful guide request demonstrates delivery, not comprehension or continued availability after context compaction. Request the guide again when its instructions are no longer accurately available; PMCP does not infer or manage consumer memory. Guide version compatibility and proof of consultation are distinct concerns; a version field alone does not establish that a guide has been requested.

Session identity, guide versioning and enforcement across MCP and the public API are open implementation decisions. Account for reconnecting clients, subagents and stateless HTTP callers; a claimed guide version alone does not prove delivery. No additional public knowledge operation is required for them.

## 8. Canonical Markdown

Canonical Markdown is the public representation for retrieving and authoring knowledge and rules. Both guides are also intended to be concise Markdown.

Markdown is chosen for natural authoring and reading, native prose and code blocks, low structural overhead and ease of inspection. Repeated information should be avoided.

The format must be:

- Human-readable and suitable for AI authoring.
- Deterministic and unambiguous.
- Capable of representing context, framing, rules and composition without exposing the internal storage model.
- Deduplicated without losing meaning or associations.
- Suitable for lossless read-modify-write and selective update workflows, without requiring the consumer to regenerate unchanged payloads. A complete resolved collection returned by get_knowledge must be valid input to write_knowledge for that collection, and a selected section must be usable as partial-write input. Unchanged round trips must preserve knowledge and relationships without creating new revisions.
- Preserve collection boundaries in batched reads; overviews and unchanged acknowledgements are navigation or status responses, not collection write input.
- Distinguish new definitions, local content, reused definitions and exact revision-pinned back-references, including those representing consumer-declared known knowledge.
- Keep the smallest valid collection short and natural; introduce additional syntax only for capabilities that need it.
- Self-explanatory on reads through clear headings, labels and public back-references.
- Able to reference reusable knowledge explicitly, including its revision where needed.
- Strictly parseable and validatable.

Rules must be visibly distinct from explanatory knowledge, presented as readable constraints with explicit applicability to the relevant context or perspective. Preserve conditions, directives, severity, alternatives and relevant enforcement semantics rather than reducing rules to ambiguous one-line summaries. Rule schemas are normally hidden on reads; present rule fields compactly, show a shared rule only once per response, and preserve its applicability through labels or back-references. The authoring contract must support lossless reuse of unchanged rules and a validated representation for new or edited rules. Readability must not discard information necessary for safe round-trip authoring.

### Public terminology

The public language uses four nouns consistently. Perspective describes how a section presents knowledge, not an additional public entity. Knowledge is the umbrella term. These names do not introduce additional internal entities or prescribe a final Markdown grammar.

| Public concept | Meaning | Internal representation |
| --- | --- | --- |
| Collection | Named, purposeful composition of knowledge | Document |
| Section | Knowledge presented from a particular perspective | Frame as used in a collection |
| Context | Background knowledge that grounds understanding | Context |
| Rule | Constraint applicable within its declared scope | Rule |

Content is entirely internal. Public knowledge references and per-item revisions are opaque locators and version labels, not storage identifiers. Use collection overview rather than document outline in consumer-facing language.

### 8.1 Draft heading-and-label grammar

The agreed starting point is ordinary Markdown with reserved headings and short association labels. The [canonical Markdown specification](spec/canonical-markdown.md) now details proposed name syntax, reserved headings, metadata, exact literal payloads, whole-section reuse and schema authoring. The examples below summarize the grammar; the linked draft specifies the detailed syntax. No parser or serializer has been implemented.

```markdown
# Collection: authentication

## Context: oauth2

OAuth2 enables delegated access to protected resources.

## Section: google-oauth2
Contexts: oauth2

Use Google's authorization endpoint to initiate authorization.
```

- `# Collection:` introduces a named collection. In a batch, another collection heading begins a distinct collection. `# Dependencies (read-only)` introduces external definitions that are not editable targets.
- `## Section:`, `## Context:` and `## Rule:` introduce named knowledge items.
- Section order within a collection determines composition. Context and rule definitions do not become sections by appearing in the text.
- `Contexts:` associates one or more contexts with a section. A collection-level `Contexts:` label is authoring shorthand for new sections or complete create/replace input without an explicit declaration; an explicit section declaration replaces the default rather than adding to it. Defaults expand into ordinary section associations, not a new internal relationship. Existing items in updates preserve omitted association lists, regardless of defaults. Canonical reads never emit collection-level defaults; all resolved sections show explicit contexts, and rule-bearing items show their direct rules. `Rules:` optionally associates rules with a section or context. Every section must resolve at least one context; rules are optional.
- Canonical output places structural labels immediately after the appropriate structural heading, before the blank line that introduces its payload. Input may tolerate one blank line before recognized metadata, structural keyword capitalization and insignificant structural spacing; public names, revision tokens and meaningful payload text are not normalized. The parser must distinguish metadata from literal payload unambiguously; if literal text would match tolerated metadata, use the explicit payload form. `Selection: all` identifies a complete resolved collection; a list of selected kind/name locators identifies a partial view (bare section names are input-only shorthand). New collection authoring need not include a selection label. Existing read output must always identify its selection explicitly. Association labels elsewhere are ordinary payload text. Comma-separated names are the proposed list syntax. References must resolve, and duplicate references are invalid.
- The minimal form requires no revision for new knowledge. Returned existing knowledge uses public revisions. A name alone must never imply permission to overwrite an existing item. The proposed public name syntax is lowercase ASCII kebab-case.
- Ordinary Markdown prose and code blocks remain available within payloads.

### 8.2 Public reference convention

The proposed reference syntax is collection-qualified and type-specific to avoid collisions between sections, contexts and rules.

| Reference | Meaning |
| --- | --- |
| `authentication` | Collection |
| `authentication@r8` | Exact collection revision |
| `authentication#section/google-oauth2` | Section |
| `authentication#context/oauth2` | Context |
| `authentication#rule/require-pkce` | Rule |
| `authentication#context/oauth2@r2` | Exact context revision |

Local names may be used in association labels when the expected kind is known and the name is unambiguous within the current collection. Canonical reads use short names for current local definitions represented in the editable block, and exact collection-qualified revision-pinned references for historical and external dependencies. Names never resolve implicitly across collections in a batch. Ambiguity is rejected.

An editable item heading revision is its base revision. A collection heading revision is informational for independent updates and appends, and a required current base revision for removal or replacement. An explicit unpinned local association resolves to the submitted local definition, otherwise the current stored local definition. If no definition is submitted and this would change an existing bound revision, return CONFLICT with exact alternatives to retain or adopt. Omission preserves the exact association list; a pin is exact. Reject ambiguous or missing targets. An unchanged submitted stale definition may anchor an existing exact binding but must not become a new historical binding without an explicit pin. See the canonical Markdown specification for no-op classification and relevant dependency validation. A revision-pinned association (local or fully qualified) identifies the exact existing revision and does not follow local edits. A revision on a read-only dependency heading identifies the exact dependency, not an editable base revision. Heading revisions are sufficient for edits represented in Markdown; explicit removals and other operations without headings need equivalent revision protection. Revision tokens must be validated against the complete public identity they describe, never merely against a matching token value. A copied heading revision from another collection must produce a specific error directing the author to define a new item or use an explicit reuse reference. Revision labels are opaque; the examples do not prescribe a revision algorithm. The draft name and reference grammar is specified in the linked canonical Markdown specification. An omitted local definition need not be resubmitted. Explicit historical and external bindings use exact qualified references.

```markdown
# Collection: mobile-authentication

## Section: google-mobile-login
Contexts: authentication#context/oauth2@r2

Use the system browser for Google authorization.
```

Reusing a context also preserves its applicable rules. Explicit references reuse the named knowledge, rather than requiring the writer to reproduce its payload.

### 8.3 Rules

A rule heading names a constraint. The draft generic representation uses a fenced JSON object with readable fields, preserving every schema-defined property. A schema-specific readable projection may be added only if lossless and reversible.

The proposed `Schema:` label accepts an exact existing rule reference to reuse that rule's schema. For a new schema, `Schema: inline` introduces a fenced `pmcp-schema` JSON Schema object followed by the fenced `json` rule payload. Ordinary reads omit the schema body and identify its association through an exact rule revision reference. This requires no separate schema entity or tool. The built-in Schema: default-v1 uses the immutable [default rule schema](schemas/default-rule-v1.schema.json) for ordinary rules. Its canonical readable form uses Severity and Condition metadata and the directive as the body, decoded into the same validated JSON. Accept fenced JSON as a lossless alternative; use it on reads when the projection cannot preserve exact values. The proposed baseline uses self-contained JSON Schema 2020-12 and deterministic compact JSON for validated rule payloads; see the [rule and schema examples](spec/canonical-markdown.md#5-rules-and-schemas).

These are draft technical choices, not executed validation. PMCP validates rule structure, never assumes compliance or executes rule content.

### 8.4 Resolved reads, reuse and batch boundaries

A complete collection:

```markdown
# Collection: authentication@r8
Selection: all

## Context: oauth2@r2

OAuth2 enables delegated access.

## Section: google-oauth2@r3
Contexts: oauth2

Use Google's authorization service.

## Section: microsoft-oauth2@r4
Contexts: oauth2

Use Microsoft's identity platform.
```

A partial selection:

```markdown
# Collection: authentication@r8
Selection: section/google-oauth2

## Context: oauth2@r2

OAuth2 enables delegated access.

## Section: google-oauth2@r3
Contexts: oauth2

Use Google's authorization service.
```

The selection marker prevents a partial read from being treated as complete. A complete replacement must reject a partial selection. An update affects only explicitly submitted changes, never absent sections.

External dependencies are separated visibly:

```markdown
# Collection: mobile-authentication@r4
Selection: section/google-login

## Section: google-login@r2
Contexts: authentication#context/oauth2@r2

Use the system browser for authorization.

# Dependencies (read-only)

## Context: authentication#context/oauth2@r2

OAuth2 enables delegated access.
```

Dependencies retain their exact public references and applicable rule associations. Editing a read-only definition must be rejected with guidance to edit the original explicitly or create and associate a local definition instead. Neither an ignored edit nor silent external mutation is acceptable. Batched results retain separate collection headings and selections; shared definitions appear once across the response. When extracting one collection for a write, preserve any required external references and treat resolved external definitions as read-only.

Already-held definitions are represented as item-level stubs with exact revisions and visible associations, for example:

```markdown
## Context: oauth2@r2
Rules: security#rule/require-pkce@r5
Already held: true
```

A stub omits the payload only in response to an exact consumer declaration. A pasted stub cannot create a new definition: it must resolve to the named existing revision and be valid for the target operation. Reject unresolved or mismatched stubs explicitly, directing the writer to supply a full new definition or a valid pinned reuse reference. It is a reference to existing knowledge, not an empty definition or an instruction to clear its content. The rule payload must still be returned unless independently known or already present in the response.

Identical information may be reused without merging distinct items:

```markdown
## Section: authentication-requirement@r3
Contexts: requirements

All users must authenticate using OAuth2.

## Section: authentication-design@r4
Contexts: architecture
Same text as: system-design#section/authentication-requirement@r3
```

The draft `Same text as:` label reuses only the exact information payload, not the referenced section's contexts, rules or identity. It is mutually exclusive with a literal payload. The source must resolve unambiguously; references must not introduce cycles. Reuse of an entire section instead preserves its associations as well. Retain Same text as because distinct perspectives may deliberately use identical information. The draft whole-section notation is `Reuse: exact-section-ref` on a section heading. It reuses the complete section, without overriding Contexts or Rules or supplying a separate body. See the canonical Markdown specification.

A collection-level default context is ordinary authoring shorthand:

```markdown
# Collection: authentication
Contexts: oauth2

## Context: oauth2

OAuth2 enables delegated access.

## Section: google

Use Google's authorization service.

## Section: microsoft

Use Microsoft's identity platform.
```

Canonical reads always expand this shorthand to explicit section context associations. In updates, defaults apply only to new sections, not existing or unselected sections.

### 8.5 Payload boundaries

Only the reserved keywords at their designated heading levels are structural: `# Collection:`, `# Dependencies (read-only)`, `## Section:`, `## Context:` and `## Rule:`. They are not recognized inside ordinary Markdown fenced code blocks. All other headings, including ordinary level-two headings such as `## Notes` and level-three subheadings, belong to the information payload. Metadata labels are recognized only in their designated header position, including the tolerated single blank line before metadata on input; canonical output uses no intervening blank line. Simple payloads can use ordinary prose. An explicit fenced payload form is needed when literal content would otherwise be interpreted as PMCP structure, or when exact whitespace cannot be preserved in the plain form. The fence delimiter and escaping rules must allow arbitrary embedded Markdown, including nested fences and reserved headings, to survive unchanged. Do not silently trim or rewrite content. The draft literal form is a tilde fence with info string `pmcp-payload`, using a fence length greater than leading tilde runs inside the body; the LF preceding its closing fence is a structural delimiter. The exact proposed separator and whitespace rules are recorded in the [canonical Markdown specification](spec/canonical-markdown.md#3-information-payloads).

### 8.6 Grammar acceptance tests

The first acceptance test is an unchanged resolved read submitted as a write: it must preserve all identities, revisions, content and relationships and produce no mutation. Further required tests include:

- Minimal collection with one context and section; sections without contexts rejected.
- Multiple contexts; shared contexts and rules emitted once with preserved applicability.
- External revision-pinned reuse; distinct items with identical payloads remain distinct.
- Partial and batched reads retain selection and collection boundaries.
- Opt-in already-held references retain scope and exact revisions.
- Embedded headings, fences and meaningful whitespace round-trip without ambiguity.
- Structured rules remain schema-valid and lossless; oversized payloads receive actionable errors.
- A partial edit does not alter unrelated or shared knowledge; an unchanged partial round trip is a no-op and a partial replacement is rejected.
- Changes to read-only dependencies are rejected; multiple editable collection targets are rejected with the single-collection alternative.
- Short local names resolve only in their collection; pinned association revisions and editable base revisions have distinct semantics.
- Collection default contexts expand to explicit section associations on reads; omitted associations on existing item updates preserve exact bindings. Explicit local references resolve without requiring unchanged definitions to be resubmitted.
- Local forks report retained references and safe rebind snippets; matching redundant cursor and collection arguments pass shape validation and require server-side agreement checks.
- Unchanged resubmitted definitions do not revert concurrent edits; explicit bare rebinds that would change an existing revision without a submitted definition yield actionable conflicts.
- The readable default-v1 rule form and JSON fallback preserve exact validated rule values.
- INVALID_REQUEST errors use plain-language corrective guidance with examples; no implicit argument coercion or identifier renaming.
- Ordinary Markdown headings and metadata-like payload lines are preserved; structural markup is excluded from role-specific payload sizes.
- Complete already-held collection revisions expand only to verifiable exact knowledge; search results and partial reads do not imply possession.
- Conditional mixed batches preserve selection status and dependencies; strict size limits never silently truncate resolved knowledge.
- Plain-language search succeeds without a guide; deterministic usage search returns base revisions and association lists suitable for targeted writes.
- An atomic single-collection update can modify, add and remove items together; any invalid change rejects the entire update.
- Association-only edits preserve unchanged information, and foreign base revisions or invalid already-held stubs receive specific errors.
- Tolerated structural variations canonicalize without changing names, revisions or payloads.

These are design acceptance criteria, not executed tests. Concrete scenarios and expected outcomes are in [contract acceptance fixtures](tests/fixtures/contract-cases.md). Validate the draft grammar and request/response interfaces against these fixtures before implementation.

## 9. Validation and persistence

PMCP should validate internal entity structure, references, role-specific size limits, content checksum integrity and rule payloads against their referenced JSON Schemas. Missing or invalid dependencies must be rejected.

Prefer a simple, content-addressable storage implementation without an unnecessary database dependency. A logical relational model does not require a relational database.

The original static asset design assumed read-only deployment. Runtime authoring changes that assumption: durable writes, consistent publication and authorized access must be designed explicitly. The Cloudflare deployment target is retained as a direction, not a commitment to a particular persistence mechanism.

Storage layout, schema files, ingestion from GitHub Markdown, indexing, publication, access control and lifecycle management will be specified after the public formats and operation contracts are established.

## 10. Next design work

The architectural foundation and v1.13 public contract are recorded. Omission preserves associations, explicit bare references cannot silently upgrade or retain ambiguous revisions, unchanged resubmitted definitions are not mutations, and local forks provide actionable rebind guidance. Matching redundant collection and cursor parameters are accepted. Default rules have a readable Markdown projection. The review refinements simplify the interface without weakening strict validation.

| Artifact | Status |
| --- | --- |
| [Canonical Markdown](spec/canonical-markdown.md) | Draft lexical and semantic specification |
| [Search guide](guides/search-guide.md) | Independent guide v1.0, 1,529 UTF-8 bytes |
| [Writing guide](guides/write-guide.md) | Independent guide v1.0, 3,763 UTF-8 bytes |
| [Public request schemas](schemas/) | Five flat, documented tool schemas |
| [Server-side validation](spec/request-validation.md) | Strict argument and semantic validation contract |
| [Default rule schema](schemas/default-rule-v1.schema.json) | Versioned rule authoring convenience |
| [Public responses and errors](spec/public-responses.md) | Draft results, acknowledgements and errors |
| [Request and rule tests](tests/test_request_schemas.py) | Executed: 81 request cases, 6 default-rule cases, 5 public-schema simplicity checks and 2 guide budget checks passed |
| [Contract acceptance fixtures](tests/fixtures/contract-cases.md) | Behavioral scenarios; not executed |

Both guides fit the proposed 4,096-byte limit including final newlines. Each guide has its own independent version, starting at v1.0 for this format; only an actual change to the required writing guide invalidates its consultation proof, not an unrelated specification release. The v1.13 suite ran locally with jsonschema 4.26.0: all four unittest methods passed, including 81 request cases, 6 default-rule cases, public schema checks and guide budgets. All ten test input files (seven schemas, two guides and the test module) were verified against their GitHub blob hashes. This validates request shapes and rule objects, not server behavior. Stateful cursor equality, Markdown decoding, collection agreement, association resolution, authorization and copy-on-write behavior remain acceptance criteria. No server implementation has been added.

Run the development-only tests from the repository root:

```sh
python -m pip install -r tests/requirements.txt
python -m unittest discover -s tests -p "test_*.py" -v
```

1. Finalize guide-delivery scope for MCP and HTTP, revision retention, authorization and verified rule provenance, schema resource safety, aggregate limits, pagination and rule conflict handling.
2. Implement the parser and serializer with executable acceptance fixtures; the first behavioral acceptance test is an unchanged read-to-write no-op.
3. Design persistence, indexing, authorization and Cloudflare deployment against the established public contracts.
4. Connect the five operations and test end-to-end behavior.

Deferred implementation candidates: opt-in cross-request omission (but not its grammar design), atomic multi-collection writes, explicitly requested partial delivery and nonblocking semantic near-duplicate suggestions. No token estimation, automatic full matching payloads in search results, temporary rejected-document storage, recursive contexts, implicit session knowledge retention or automatic propagation of shared edits.

Do not add public operations or internal abstractions merely to anticipate hypothetical requirements.

**Five public operations. Five internal entities. One canonical knowledge and rules interchange format. Small knowledge, small reads, small writes. Simplicity first.**
