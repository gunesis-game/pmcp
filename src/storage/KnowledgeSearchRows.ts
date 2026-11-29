import type { KnowledgeTransaction, SqlValue } from "./KnowledgeTransaction.ts";
import type { SearchFilters, SearchPosition } from "../knowledge/SearchCursor.ts";

const kinds=["collection","context","rule","section"];
const itemTables={
  context:["collection_contexts","context_revisions","contexts","context_id","content_id"],
  rule:["collection_rules","rule_revisions","rules","rule_id","rule_content_id"],
  section:["collection_sections","section_revisions","frames","frame_id","content_id"]
} as const;

/** Bounded keyset discovery from current authorized memberships. */
export class KnowledgeSearchRows {
  readonly #tx:KnowledgeTransaction;
  constructor(tx:KnowledgeTransaction){this.#tx=tx;}
  async candidates(principal:string,filters:SearchFilters,after:SearchPosition|undefined,limit:number){
    const selected=filters.kinds??kinds;
    const branches:string[]=[];
    const args:SqlValue[]=[];
    for(const kind of kinds){
      if(!selected.includes(kind))continue;
      if(kind==="collection"){
        branches.push("SELECT h.collection,'collection' AS kind,'' AS name,h.revision,'' AS payload FROM collection_permissions p JOIN collection_heads h ON h.collection=p.collection WHERE p.principal=? AND p.action='read'");
      }else{
        const [membership,revisions,entities,id,content]=itemTables[kind as keyof typeof itemTables];
        branches.push("SELECT h.collection,'"+kind+"' AS kind,m.name,m.revision,c.content AS payload FROM collection_permissions p JOIN collection_heads h ON h.collection=p.collection JOIN "+membership+" m ON m.collection=h.collection AND m.collection_revision=h.revision JOIN "+revisions+" r ON r.collection=m.collection AND r.name=m.name AND r.revision=m.revision JOIN "+entities+" e ON e.id=r."+id+" JOIN content c ON c.id=e."+content+" WHERE p.principal=? AND p.action='read'");
      }
      args.push(principal);
    }
    if(!branches.length)return [];
    const conditions:string[]=[];
    if(filters.scope?.length){
      conditions.push("collection IN ("+filters.scope.map(()=>"?").join(",")+")");args.push(...filters.scope);
    }
    if(after){conditions.push("(collection,kind,name)>(?,?,?)");args.push(after.collection,after.kind,after.name);}
    // Query matching is performed only on a bounded candidate page by the caller.
    // Never scan an unbounded payload table for a substring.
    const sql="SELECT collection,kind,name,revision,payload FROM ("+branches.join(" UNION ALL ")+")"+
      (conditions.length?" WHERE "+conditions.join(" AND "):"")+" ORDER BY collection,kind,name LIMIT ?";
    args.push(limit);
    return (await this.#tx.query(sql,args)).map(r=>({collection:String(r.collection),kind:String(r.kind),name:String(r.name),revision:String(r.revision),payload:String(r.payload)}));
  }
}
