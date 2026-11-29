-- Initial durable knowledge schema. Apply in one explicit migration transaction.
-- Foreign key enforcement must be enabled and verified on every connection.
CREATE TABLE content (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=64 AND id NOT GLOB '*[^0-9a-f]*'),
  content TEXT NOT NULL
) STRICT;
CREATE TABLE rules (
  id TEXT PRIMARY KEY NOT NULL,
  rule_content_id TEXT NOT NULL REFERENCES content(id),
  rule_schema_content_id TEXT NOT NULL REFERENCES content(id)
) STRICT;
CREATE TABLE contexts (
  id TEXT PRIMARY KEY NOT NULL,
  content_id TEXT NOT NULL REFERENCES content(id)
) STRICT;
CREATE TABLE frames (
  id TEXT PRIMARY KEY NOT NULL,
  content_id TEXT NOT NULL REFERENCES content(id)
) STRICT;
CREATE TABLE documents (
  id TEXT PRIMARY KEY NOT NULL
) STRICT;

CREATE TABLE context_rules (
  context_id TEXT NOT NULL REFERENCES contexts(id),
  rule_id TEXT NOT NULL REFERENCES rules(id),
  position INTEGER NOT NULL CHECK(position>=0),
  PRIMARY KEY(context_id,position),
  UNIQUE(context_id,rule_id)
) STRICT;
CREATE TABLE frame_contexts (
  frame_id TEXT NOT NULL REFERENCES frames(id),
  context_id TEXT NOT NULL REFERENCES contexts(id),
  position INTEGER NOT NULL CHECK(position>=0),
  PRIMARY KEY(frame_id,position),
  UNIQUE(frame_id,context_id)
) STRICT;
CREATE TABLE frame_rules (
  frame_id TEXT NOT NULL REFERENCES frames(id),
  rule_id TEXT NOT NULL REFERENCES rules(id),
  position INTEGER NOT NULL CHECK(position>=0),
  PRIMARY KEY(frame_id,position),
  UNIQUE(frame_id,rule_id)
) STRICT;
CREATE TABLE document_frames (
  document_id TEXT NOT NULL REFERENCES documents(id),
  frame_id TEXT NOT NULL REFERENCES frames(id),
  position INTEGER NOT NULL CHECK(position>=0),
  PRIMARY KEY(document_id,position)
) STRICT;

-- Public identity is deliberately separate from shared internal entity IDs.
-- Immutable revisions retain the original collection/name association.
CREATE TABLE collections (
  name TEXT PRIMARY KEY NOT NULL
) STRICT;
CREATE TABLE collection_revisions (
  collection TEXT NOT NULL REFERENCES collections(name),
  revision TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id),
  PRIMARY KEY(collection,revision)
) STRICT;
CREATE TABLE collection_heads (
  collection TEXT PRIMARY KEY NOT NULL,
  revision TEXT NOT NULL,
  FOREIGN KEY(collection,revision) REFERENCES collection_revisions(collection,revision)
) STRICT;
CREATE TABLE section_revisions (
  collection TEXT NOT NULL REFERENCES collections(name),
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  frame_id TEXT NOT NULL REFERENCES frames(id),
  PRIMARY KEY(collection,name,revision)
) STRICT;
CREATE TABLE context_revisions (
  collection TEXT NOT NULL REFERENCES collections(name),
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  context_id TEXT NOT NULL REFERENCES contexts(id),
  PRIMARY KEY(collection,name,revision)
) STRICT;
CREATE TABLE rule_revisions (
  collection TEXT NOT NULL REFERENCES collections(name),
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  rule_id TEXT NOT NULL REFERENCES rules(id),
  PRIMARY KEY(collection,name,revision)
) STRICT;
-- Exact public identities associated with each published collection snapshot.
CREATE TABLE collection_sections (
  collection TEXT NOT NULL,
  collection_revision TEXT NOT NULL,
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position>=0),
  PRIMARY KEY(collection,collection_revision,position),
  UNIQUE(collection,collection_revision,name),
  FOREIGN KEY(collection,collection_revision) REFERENCES collection_revisions(collection,revision),
  FOREIGN KEY(collection,name,revision) REFERENCES section_revisions(collection,name,revision)
) STRICT;
CREATE TABLE collection_contexts (
  collection TEXT NOT NULL,
  collection_revision TEXT NOT NULL,
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY(collection,collection_revision,name),
  FOREIGN KEY(collection,collection_revision) REFERENCES collection_revisions(collection,revision),
  FOREIGN KEY(collection,name,revision) REFERENCES context_revisions(collection,name,revision)
) STRICT;
CREATE TABLE collection_rules (
  collection TEXT NOT NULL,
  collection_revision TEXT NOT NULL,
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY(collection,collection_revision,name),
  FOREIGN KEY(collection,collection_revision) REFERENCES collection_revisions(collection,revision),
  FOREIGN KEY(collection,name,revision) REFERENCES rule_revisions(collection,name,revision)
) STRICT;
-- Store exact public dependency pins rather than inferring origin from shared IDs.
CREATE TABLE section_context_pins (
  collection TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position>=0),
  target_collection TEXT NOT NULL, target_name TEXT NOT NULL, target_revision TEXT NOT NULL,
  PRIMARY KEY(collection,name,revision,position),
  UNIQUE(collection,name,revision,target_collection,target_name,target_revision),
  FOREIGN KEY(collection,name,revision) REFERENCES section_revisions(collection,name,revision),
  FOREIGN KEY(target_collection,target_name,target_revision) REFERENCES context_revisions(collection,name,revision)
) STRICT;
CREATE TABLE section_rule_pins (
  collection TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position>=0),
  target_collection TEXT NOT NULL, target_name TEXT NOT NULL, target_revision TEXT NOT NULL,
  PRIMARY KEY(collection,name,revision,position),
  UNIQUE(collection,name,revision,target_collection,target_name,target_revision),
  FOREIGN KEY(collection,name,revision) REFERENCES section_revisions(collection,name,revision),
  FOREIGN KEY(target_collection,target_name,target_revision) REFERENCES rule_revisions(collection,name,revision)
) STRICT;
CREATE TABLE context_rule_pins (
  collection TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position>=0),
  target_collection TEXT NOT NULL, target_name TEXT NOT NULL, target_revision TEXT NOT NULL,
  PRIMARY KEY(collection,name,revision,position),
  UNIQUE(collection,name,revision,target_collection,target_name,target_revision),
  FOREIGN KEY(collection,name,revision) REFERENCES context_revisions(collection,name,revision),
  FOREIGN KEY(target_collection,target_name,target_revision) REFERENCES rule_revisions(collection,name,revision)
) STRICT;
CREATE TABLE collection_permissions (
  collection TEXT NOT NULL REFERENCES collections(name),
  principal TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('read','write')),
  PRIMARY KEY(collection,principal,action)
) STRICT;
CREATE INDEX permission_principal ON collection_permissions(principal,action,collection);
CREATE INDEX section_context_usage ON section_context_pins(target_collection,target_name,target_revision);
CREATE INDEX section_rule_usage ON section_rule_pins(target_collection,target_name,target_revision);
CREATE INDEX context_rule_usage ON context_rule_pins(target_collection,target_name,target_revision);
