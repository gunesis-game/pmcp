import type { Kind, Pin, Reference, ResolvedItem } from "../knowledge/Reference.ts";
import type { CollectionSnapshot } from "../write/MutationPlan.ts";
import type { KnowledgeTransaction, SqlRow } from "./KnowledgeTransaction.ts";

const tables={
  section:{revision:"section_revisions",membership:"collection_sections",entity:"frames",id:"frame_id"},
  context:{revision:"context_revisions",membership:"collection_contexts",entity:"contexts",id:"context_id"},
  rule:{revision:"rule_revisions",membership:"collection_rules",entity:"rules",id:"rule_id"}
} as const;

/** Indexed reads against a single database transaction. Not a public authorization boundary. */
export class KnowledgeRows {
  readonly #tx:KnowledgeTransaction;
  constructor(tx:KnowledgeTransaction){this.#tx=tx;}

  async allowed(principal:string,collection:string,action:"read"|"write"):Promise<boolean>{
    return (await this.#tx.query("SELECT 1 AS allowed FROM collection_permissions WHERE collection=? AND principal=? AND action=?",[collection,principal,action])).length===1;
  }

  async snapshot(collection:string, exactRevision?:string):Promise<CollectionSnapshot|undefined>{
    const head=(await this.#tx.query(exactRevision===undefined?"SELECT revision FROM collection_heads WHERE collection=?":"SELECT revision FROM collection_revisions WHERE collection=? AND revision=?",exactRevision===undefined?[collection]:[collection,exactRevision]))[0];
    if(!head)return undefined;
    const revision=String(head.revision);
    const membership=async(kind:Kind)=>{
      const rows=await this.#tx.query("SELECT name,revision FROM "+tables[kind].membership+
        " WHERE collection=? AND collection_revision=? ORDER BY "+(kind==="section"?"position":"name")+" LIMIT 4097",[collection,revision]);
      if(rows.length>4096)throw new Error("Collection membership limit exceeded.");
      return rows.map(row=>({collection,kind,name:String(row.name),revision:String(row.revision)}));
    };
    return {name:collection,revision,sections:await membership("section"),contexts:await membership("context"),rules:await membership("rule")};
  }

  async entityId(pin:Pin):Promise<string>{
    const table=tables[pin.kind];
    const row=(await this.#tx.query("SELECT "+table.id+" AS id FROM "+table.revision+" WHERE collection=? AND name=? AND revision=?",
      [pin.collection,pin.name,pin.revision]))[0];
    if(!row || typeof row.id!=="string")throw new Error("Referenced entity unavailable.");
    return row.id;
  }

  async lookup(ref:Reference):Promise<ResolvedItem|undefined>{
    const table=tables[ref.kind];
    let revision=ref.revision;
    if(revision===undefined){
      const row=(await this.#tx.query("SELECT m.revision FROM collection_heads h JOIN "+table.membership+
        " m ON m.collection=h.collection AND m.collection_revision=h.revision WHERE h.collection=? AND m.name=?",[ref.collection,ref.name]))[0];
      if(!row)return undefined;
      revision=String(row.revision);
    }
    const args=[ref.collection,ref.name,revision];
    const rule=ref.kind==="rule";
    const row=(await this.#tx.query("SELECT c.content AS payload"+(rule?",s.content AS schema_json":"")+
      " FROM "+table.revision+" r JOIN "+table.entity+" e ON e.id=r."+table.id+
      " JOIN content c ON c.id=e."+(rule?"rule_content_id":"content_id")+
      (rule?" JOIN content s ON s.id=e.rule_schema_content_id":"")+
      " WHERE r.collection=? AND r.name=? AND r.revision=?",args))[0];
    if(!row)return undefined;
    const pins=async(table:string,kind:Kind):Promise<Pin[]>=>{
      const rows=await this.#tx.query("SELECT target_collection,target_name,target_revision FROM "+table+
        " WHERE collection=? AND name=? AND revision=? ORDER BY position LIMIT 129",args);
      if(rows.length>128)throw new Error("Stored association limit exceeded.");
      return rows.map((r:SqlRow)=>({collection:String(r.target_collection),name:String(r.target_name),revision:String(r.target_revision),kind}));
    };
    return {reference:{...ref,revision},payload:String(row.payload),
      contexts:ref.kind==="section"?await pins("section_context_pins","context"):[],
      rules:rule?[]:await pins(ref.kind==="section"?"section_rule_pins":"context_rule_pins","rule"),
      ...(rule?{schemaJson:String(row.schema_json)}:{})};
  }
}
