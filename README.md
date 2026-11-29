# Specification: Content-Addressable Markdown Documentation MCP Server

**Version:** 1.0.0  
**Status:** Draft  
**Target Infrastructure:** Cloudflare Workers (Static Assets) / Cloudflare Containers (Node.js / TypeScript)  

---

## 1. Overview & Problem Statement

AI agents routinely over-fetch markdown documentation when given direct filesystem access or full-document retrieval tools, exhausting context windows with irrelevant sections.

This specification defines a **Content-Addressable Documentation MCP (Model Context Protocol) Server** that:
1. Ingests Markdown files from a source GitHub repository at build time.
2. Splits documents structurally by heading into immutable, content-addressed section blobs (`SHA-256`).
3. Generates a lightweight metadata routing index (`manifest.json`) decoupled from raw prose.
4. Validates all generated filesystem artifacts against strict **JSON Schemas (Draft 2020-12)** before deployment.
5. Enforces a **two-step retrieval pattern** via MCP tools so agents discover lightweight pointers first and fetch individual sections strictly on demand.

---

## 2. System Architecture

```text
┌────────────────────┐      ┌──────────────────────────┐      ┌──────────────────────────┐
│  GitHub Docs Repo  │ ───► │   Build & Validation CLI │ ───► │  Validated CAS Store     │
│  (*.md files)      │      │  • Heading Parser        │      │  • manifest.json         │
└────────────────────┘      │  • SHA-256 Hasher        │      │  • blobs/<xx>/<hash>.json│
                            │  • Ajv Schema Validator  │      └────────────┬─────────────┘
                            └──────────────────────────┘                   │
                                                                           ▼
┌────────────────────┐      ┌──────────────────────────┐      ┌──────────────────────────┐
│     AI Agent       │ ◄──► │  Cloudflare MCP Server   │ ◄─── │  Read-Only File / Asset  │
│  (MCP Client)      │      │  • search_docs()         │      │  Lookup (Zero DB)        │
└────────────────────┘      │  • get_doc_outline()     │      └──────────────────────────┘
                            │  • get_section()         │
                            └──────────────────────────┘
```

### Design Principles
* **Zero Database Dependency:** Storage consists solely of static JSON files on disk (served via Cloudflare Workers Static Assets or a Cloudflare Container filesystem).
* **Content-Addressable Identity:** Sections are identified by the first 16 hex characters of their normalized `SHA-256` hash rather than mutable line numbers or sequential chunk IDs.
* **Automatic Deduplication:** Identical sections across different documents share a single blob file on disk.
* **Fail-Fast Schema Enforcement:** Build pipelines abort if any generated blob or manifest entry fails JSON Schema validation or referential integrity checks.

---

## 3. Filesystem Layout

```text
cas-store/
├── schemas/
│   ├── manifest.schema.json       # JSON Schema (2020-12) for manifest.json
│   └── section-blob.schema.json   # JSON Schema (2020-12) for blob files
├── manifest.json                  # Master metadata index & document outlines
└── blobs/
    ├── 3c/
    │   └── 3c19b04e7712fa09.json  # Immutable section payload
    └── a9/
        └── a94f82c10e4b8812.json  # Immutable section payload
```

* Blobs are sharded into two-character subdirectories (`blobs/<hash[0..1]>/<hash>.json`) to maintain optimal directory lookup performance at scale.

---

## 4. Parsing & Hashing Rules

### 4.1 Section Splitting
* Documents are parsed line-by-line while tracking fenced code blocks (` ``` ` or `~~~`) so `#` comments inside code snippets are never treated as headings.
* Each ATX heading (`#` through `######`) starts a new section.
* Content appearing before the first heading in a file is assigned `heading_level: 0` and uses the filename stem as its title.
* **`heading_level`**: Integer `0`–`6` corresponding to heading depth (`#` = `1`, `##` = `2`, etc.).
* **`heading_path`**: Hierarchical breadcrumb joined by `" > "` (e.g., `"Authentication > OAuth2 Setup > Token Refresh"`).

### 4.2 Content Normalization & Hashing
Before computing the section hash:
1. Normalize line endings (`\r\n` $\rightarrow$ `\n`).
2. Trim leading and trailing whitespace from both the heading title and section body.
3. Compute `SHA-256` over `${normalized_title}\n${normalized_body}` encoded as UTF-8.
4. Truncate the lowercase hexadecimal digest to **16 characters** (`^[a-f0-9]{16}$`).

### 4.3 Token Estimation
* `token_estimate` is calculated as `Math.max(1, Math.ceil(content.length / 4))` and stored in both the blob and manifest so agents can budget context usage prior to fetching content.

---

## 5. JSON Schemas

### 5.1 `manifest.schema.json`

Validates `cas-store/manifest.json`. Prohibits full section bodies from entering the search index (`additionalProperties: false`).

```json
{
  "$schema": "https://json-schema.org",
  "$id": "https://cas-docs.local",
  "title": "CAS Documentation Manifest",
  "type": "object",
  "required": ["schema_version", "generated_at", "source_repo", "documents", "sections"],
  "additionalProperties": false,
  "properties": {
    "schema_version": {
      "type": "string",
      "const": "1.0.0"
    },
    "generated_at": {
      "type": "string",
      "format": "date-time"
    },
    "source_repo": {
      "type": "object",
      "required": ["owner", "repo", "branch", "commit_sha"],
      "additionalProperties": false,
      "properties": {
        "owner": { "type": "string", "minLength": 1 },
        "repo": { "type": "string", "minLength": 1 },
        "branch": { "type": "string", "minLength": 1 },
        "commit_sha": { "type": "string", "pattern": "^[a-f0-9]{7,40}$" }
      }
    },
    "documents": {
      "type": "object",
      "propertyNames": { "pattern": "\\.md$" },
      "additionalProperties": {
        "type": "object",
        "required": ["title", "tags", "outline"],
        "additionalProperties": false,
        "properties": {
          "title": { "type": "string", "minLength": 1 },
          "tags": {
            "type": "array",
            "items": { "type": "string", "minLength": 1 },
            "uniqueItems": true
          },
          "outline": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "object",
              "required": ["position", "heading_level", "heading_path", "section_hash", "token_estimate"],
              "additionalProperties": false,
              "properties": {
                "position": { "type": "integer", "minimum": 0 },
                "heading_level": { "type": "integer", "minimum": 0, "maximum": 6 },
                "heading_path": { "type": "string", "minLength": 1 },
                "section_hash": { "$ref": "#/$defs/sectionHash" },
                "token_estimate": { "type": "integer", "minimum": 1 }
              }
            }
          }
        }
      }
    },
    "sections": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["section_hash", "doc_path", "heading_path", "tags", "preview", "token_estimate"],
        "additionalProperties": false,
        "properties": {
          "section_hash": { "$ref": "#/$defs/sectionHash" },
          "doc_path": { "type": "string", "pattern": "\\.md$" },
          "heading_path": { "type": "string", "minLength": 1 },
          "tags": {
            "type": "array",
            "items": { "type": "string", "minLength": 1 }
          },
          "preview": {
            "type": "string",
            "maxLength": 200
          },
          "token_estimate": { "type": "integer", "minimum": 1 }
        }
      }
    }
  },
  "$defs": {
    "sectionHash": {
      "type": "string",
      "pattern": "^[a-f0-9]{16}$"
    }
  }
}
```

### 5.2 `section-blob.schema.json`

Validates every immutable file at `cas-store/blobs/<prefix>/<section_hash>.json`.

```json
{
  "$schema": "https://json-schema.org",
  "$id": "https://cas-docs.local",
  "title": "CAS Section Blob",
  "type": "object",
  "required": ["section_hash", "heading", "content", "token_estimate"],
  "additionalProperties": false,
  "properties": {
    "section_hash": {
      "type": "string",
      "pattern": "^[a-f0-9]{16}$"
    },
    "heading": {
      "type": "string",
      "minLength": 1
    },
    "content": {
      "type": "string",
      "minLength": 1
    },
    "token_estimate": {
      "type": "integer",
      "minimum": 1
    }
  }
}
```

---

## 6. Build & Validation Pipeline

During build (CI/CD pipeline or Container sync):
1. **Fetch Tree:** Retrieve repository tree via GitHub REST API (`GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1`) and filter for `*.md` blobs.
2. **Parse & Hash:** Extract optional YAML frontmatter (`title`, `tags`), split markdown into sections, and compute `section_hash` values.
3. **Validate Blobs:** Validate each blob object against `section-blob.schema.json` using `Ajv`. Write valid blobs to `blobs/<hash[0..1]>/<hash>.json`.
4. **Validate Manifest:** Assemble `manifest.json` and validate against `manifest.schema.json`.
5. **Referential Integrity Check:** Verify that every `section_hash` referenced in `manifest.json` resolves to an existing file on disk and that its internal `section_hash` property matches its filename.
6. **Garbage Collection:** Delete any `.json` files in `blobs/` whose hash is no longer present in the active `manifest.json`.

---

## 7. MCP Tool Interface

The MCP server exposes three read-only tools over Streamable HTTP (`/mcp`):

### 7.1 `search_docs`
