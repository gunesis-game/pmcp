# PMCP — Content-Addressable Knowledge MCP Server

**Version:** 1.1.0  
**Status:** Draft — architecture and public capabilities  
**Target infrastructure:** Cloudflare / TypeScript (persistence and deployment design pending)

## 1. Purpose

PMCP enables AI agents and other API consumers to discover, retrieve and author structured knowledge through a small, stable public interface.

Knowledge is independent of the document in which it appears. Documents compose deliberately framed information, grounded in context and associated with explicit rules.

**Simplicity first.** Expose meaning and capabilities; hide implementation mechanics.

Markdown is the public interchange format. The internal relational model, checksums, storage, indexes and reference resolution are implementation details, not prerequisites for using PMCP.

## 2. Design principles

- Content is immutable, independently addressable and deduplicated.
- Documents compose knowledge; they do not own content.
- Context supplies the background that gives information meaning.
- Framing deliberately selects or presents information from a particular perspective.
- Every frame must have a context.
- Rules describe explicit, independently reusable constraints.
- Context, frame and rule payloads must be small and focused.
- The writer performs meaningful decomposition; PMCP validates it structurally and enforces size limits.
- PMCP resolves relationships and removes redundant payloads before presenting a document.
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
  context_Id: Id;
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
    FRAME }o--|| CONTEXT : requires
    FRAME }o--|| CONTENT : presents
    CONTEXT }o--|| CONTENT : explains
    FRAME }o--o{ RULE : associates
    CONTEXT }o--o{ RULE : associates
    RULE }o--|| CONTENT : "rule payload"
    RULE }o--|| CONTENT : "rule schema"
```

Document frame order is significant. Whether an empty document is valid remains open; the diagram depicts a populated document. Rules are optional, represented by empty arrays when absent. A frame must reference exactly one existing context. Multiple frames and documents can reuse the same entities.

### 4.1 Content

Content stores an opaque text payload identified by its checksum. It does not contain a document owner, heading hierarchy, context, frame or rule classification.

The same payload can be referenced in any role where it satisfies that role's validation requirements. Identical payloads are stored once; changed payloads receive new content identities.

SHA-256 over the exact UTF-8 payload, using the full digest, is the proposed checksum convention. JSON rule payloads and schemas are represented as serialized text in the same content store. Canonicalization and normalization rules will be finalized with the interchange grammar; meaningful whitespace must not be lost.

### 4.2 Rule

A rule associates a content payload with the JSON Schema that defines its valid structure. Both the rule and its schema are represented by content references, allowing schemas and identical rule payloads to be reused.

For example, a rule schema may define a rule identifier, severity, activation condition, directive and enforcement instruction. A concrete rule may prohibit deprecated OAuth2 implicit authorization flows and require Authorization Code Flow with PKCE instead.

PMCP validates a rule payload against its referenced schema. It does not hardcode a universal rule vocabulary or claim to enforce arbitrary AI behaviour merely by returning a rule. The schema defines structure; the consumer interprets the constraint. Semantic rule conflict handling remains a design question.

Rules should address one constraint each. Multiple small rules can be associated with a context or frame without combining unrelated directives into a single payload.

### 4.3 Context

A context references one payload that establishes background understanding. It can associate zero or more rules relevant to that subject.

Contexts are independently reusable and may be referenced by multiple frames. A context should cover one focused concept rather than an entire subject area.

### 4.4 Frame

A frame references one payload, exactly one context and zero or more rules. It represents a deliberate perspective on the contextual subject.

Frames may share payloads but differ in context or rules. Deduplication of content must not collapse distinct framing relationships.

A frame must never exist without a valid context. Context-associated and frame-associated rules must remain distinguishable. The proposed default is additive rules, without silent overrides.

### 4.5 Document

A document is an ordered collection of frame references. It does not own the frames or their content and has no separate prose payload in this logical model.

A frame may be reused in several documents. The document's composition and order must be preserved during retrieval and writing.

Document identifiers are public locators; internal entity IDs and checksums are not part of the public contract.

## 5. Size limits and decomposition

PMCP deliberately restricts the size of role-specific content to encourage small, focused and reusable knowledge units instead of pages of undifferentiated prose.

Proposed initial limits (subject to confirmation before implementation):

| Payload role | Maximum UTF-8 size |
| --- | ---: |
| Context content | 4,096 bytes |
| Frame content | 2,048 bytes |
| Rule content | 2,048 bytes |
| Rule schema content | No role-specific size limit |

The generic content store is not responsible for role-specific limits. PMCP checks the referenced payload against the limit of every role in which it is used. A rule schema is a reusable structural definition, not a rule payload; ordinary transport and resource safety limits still apply.

Oversized context, frame or rule content must be rejected with actionable feedback. PMCP must not silently truncate, summarize or automatically split it. The writer must reorganize the information into more focused contexts, frames or rules.

Size compliance does not by itself guarantee semantic atomicity. The writing guide should teach authors to keep each entity focused on one meaningful concern.

Individual limits do not bound the total size of a resolved document. Aggregate document and response limits remain to be designed.

## 6. Public boundary

The MCP and public API expose the same five knowledge operations. There are no public CRUD operations for internal content, rules, contexts or frames.

| Operation | Purpose | Session prerequisite |
| --- | --- | --- |
| `search_guide` | Explain how to express search intent | None |
| `search_document` | Discover relevant documents | Consult the search guide |
| `get_document` | Retrieve a resolved canonical Markdown document | None |
| `write_guide` | Explain how to author valid documents | None |
| `write_document` | Submit canonical Markdown for validation and persistence | Consult the writing guide |

The consumer understands documents, meaningful authoring concepts, the guide instructions and public document identifiers. It does not need to understand the internal entity model, checksums, reference tables, indexing, ranking or storage.

The tables and types in this README describe the architecture for implementers; they are not the guides delivered to consumers.

```text
             AI agent / API consumer
                        |
             Five public operations
                        |
       Guides / Markdown / document discovery
                        |
          Internal processing boundary
                        |
      Content, rules, contexts, frames, documents
                        |
                 Persistence
```

### 6.1 search_guide

Returns a concise, versioned guide describing how to communicate search intent, interpret results and retrieve relevant documents.

The guide defines the supported public search language, not how PMCP searches internally. Its syntax, examples and capabilities will be designed alongside search_document.

### 6.2 search_document

Discovers relevant documents from the consumer's expressed search intent.

PMCP may use knowledge, context, framing, rules and their relationships internally to determine relevance. The consumer does not select internal tables, traverse relationships or supply internal references.

Results should identify relevant documents and provide sufficient concise information to choose which ones to retrieve. They must not automatically expand full document content. Duplicate document results must be removed.

The query interface, supported intent expressions, matching and ranking mechanisms, result representation and limits are deliberately unspecified at this stage.

### 6.3 get_document

Retrieves a document using its public identifier and returns canonical Markdown.

Internally, PMCP resolves the document's frames, their required contexts, associated rules and referenced content. Repeated resolved references and identical payloads are deduplicated before serialization.

Deduplication must preserve distinct perspectives, context and rule associations, document composition and order. Different frames referencing identical content must not be merged solely because of that content identity.

The response exposes meaningful knowledge, not a dump of the relational model. Consumers do not perform additional internal entity lookup calls.

### 6.4 write_guide

Returns a concise, versioned guide describing the canonical Markdown authoring format, required context for framing, content size limits, focused knowledge decomposition, rule authoring and validation feedback.

The guide must contain enough information for a consumer to create valid documents without understanding PMCP's internal storage or relationships as database mechanics.

Its exact syntax and examples will be finalized with the canonical Markdown grammar.

### 6.5 write_document

Accepts canonical Markdown authored by a consumer that has consulted the writing guide in the current session.

PMCP is responsible for parsing the submitted document, validating its structure, required associations, size limits and applicable rule schemas, resolving or creating content identities, deduplicating payloads and persisting a valid document.

The writer is responsible for the meaning and decomposition of the submitted knowledge. PMCP must not silently rewrite the author's information.

A rejected write must not leave a partially published document. The concrete write interface, update semantics, shared-entity conflict behaviour, concurrency and persistence mechanics remain to be designed.

## 7. Guide consultation

Before the first search in a session, the consumer must request search_guide. Before the first write in a session, it must request write_guide. These are independent prerequisites: reading one guide does not satisfy the other.

Reading a document does not require either guide.

A guide is consulted once per session; the proposed default is to require consultation again if its version changes. The server should enforce the prerequisite rather than rely solely on a tool description. A successful guide request demonstrates consultation, not comprehension.

Session identity, guide versioning and enforcement across MCP and the public API are open implementation decisions. No additional public knowledge operation is required for them.

## 8. Canonical Markdown

Canonical Markdown is the public representation for retrieving and authoring documents. Both guides are also intended to be concise Markdown.

Markdown is chosen for natural authoring and reading, native prose and code blocks, low structural overhead and ease of inspection. Repeated information should be avoided.

The format must be:

- Human-readable and suitable for AI authoring.
- Deterministic and unambiguous.
- Capable of representing context, framing, rules and composition without exposing the internal storage model.
- Deduplicated without losing meaning or associations.
- Suitable for lossless read-modify-write workflows.
- Strictly parseable and validatable.

The exact grammar and layout are deliberately deferred. In particular, payload boundaries, escaping, how reusable knowledge is expressed, rule representation and how rule schemas are identified in the public format must be resolved before implementing the parser or serializer.

## 9. Validation and persistence

PMCP should validate internal entity structure, references, role-specific size limits, content checksum integrity and rule payloads against their referenced JSON Schemas. Missing or invalid dependencies must be rejected.

Prefer a simple, content-addressable storage implementation without an unnecessary database dependency. A logical relational model does not require a relational database.

The original static asset design assumed read-only deployment. Runtime authoring changes that assumption: durable writes, consistent publication and authorized access must be designed explicitly. The Cloudflare deployment target is retained as a direction, not a commitment to a particular persistence mechanism.

Storage layout, schema files, ingestion from GitHub Markdown, indexing, publication, access control and lifecycle management will be specified after the public formats and operation contracts are established.

## 10. Next design work

This draft establishes the architectural foundation and public capability boundary. It does not finalize the mechanics behind the tools.

1. Design the search language and search result contract together with search_guide.
2. Design the canonical Markdown grammar, write interface and validation feedback together with write_guide.
3. Specify get_document resolution, deduplication and serialization against the same grammar.
4. Finalize guide consultation and session behaviour for MCP and the public API.
5. Finalize size limits, rule handling, shared-entity updates and persistence.
6. Define formal schemas, tests, storage layout and deployment.

Do not add public operations or internal abstractions merely to anticipate hypothetical requirements.

**Five public operations. Five internal entities. One canonical knowledge interchange format. Simplicity first.**
