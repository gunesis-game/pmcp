/** Canonical SQL identifiers for immutable knowledge and collection membership. */
export class KnowledgeTables {
  static get items(){return Object.freeze({
    section:Object.freeze({revision:"section_revisions",membership:"collection_sections",entity:"frames",id:"frame_id",content:"content_id"} as const),
    context:Object.freeze({revision:"context_revisions",membership:"collection_contexts",entity:"contexts",id:"context_id",content:"content_id"} as const),
    rule:Object.freeze({revision:"rule_revisions",membership:"collection_rules",entity:"rules",id:"rule_id",content:"rule_content_id"} as const)
  } as const);}
}
