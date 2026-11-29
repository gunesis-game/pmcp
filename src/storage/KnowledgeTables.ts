/** Canonical SQL identifiers for immutable knowledge and collection membership. */
export class KnowledgeTables {
  static readonly items={
    section:{revision:"section_revisions",membership:"collection_sections",entity:"frames",id:"frame_id",content:"content_id"},
    context:{revision:"context_revisions",membership:"collection_contexts",entity:"contexts",id:"context_id",content:"content_id"},
    rule:{revision:"rule_revisions",membership:"collection_rules",entity:"rules",id:"rule_id",content:"rule_content_id"}
  } as const;
}
