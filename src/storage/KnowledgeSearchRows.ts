import type { KnowledgeTransaction, SqlValue } from "./KnowledgeTransaction.ts";
import type { SearchFilters, SearchPosition } from "../knowledge/SearchCursor.ts";

const kinds=["collection","context","rule","section"] as const;
const itemTables={
  context:["collection_contexts","context_revisions","contexts","context_id","content_id"],
  rule:["collection_rules","rule_revisions","rules","rule_id","rule_content_id"],
  section:["collection_sections","section_revisions","frames","frame_id","content_id"]
} as const;
type Candidate=SearchPosition & {revision:string;payload:string};

/** Page current identities before fetching any immutable payloads. */
export class KnowledgeSearchRows {
  readonly #tx:KnowledgeTransaction;
  constructor(tx:KnowledgeTransaction){this.#tx=tx;}
  async candidates(filters:SearchFilters,after:SearchPosition|undefined,limit:number):Promise<Candidate[]>{
    if(!Number.isSafeInteger(limit)||limit<1||limit>129)throw new Error("Invalid candidate limit.");
    const selected=filters.kinds??kinds;
    const candidates:Candidate[]=[];
    for(const kind of kinds){
      if(!selected.includes(kind))continue;
      const collection=kind==="collection";
      const name=collection?"''":"m.name";
      const conditions:string[]=[];
      const args:SqlValue[]=[];
      if(filters.scope?.length){
        conditions.push("h.collection IN ("+filters.scope.map(()=>"?").join(",")+")");args.push(...filters.scope);
      }
      if(after){
        if(kind>after.kind){conditions.push("h.collection>=?");args.push(after.collection);}
        else if(kind<after.kind||collection){conditions.push("h.collection>?");args.push(after.collection);}
        else{conditions.push("(h.collection,m.name)>(?,?)");args.push(after.collection,after.name);}
      }
      const sql="SELECT h.collection,"+name+" AS name,"+(collection?"h.revision":"m.revision")+" AS revision FROM collection_heads h"+
        (collection?"":" JOIN "+itemTables[kind][0]+" m ON m.collection=h.collection AND m.collection_revision=h.revision")+
        (conditions.length?" WHERE "+conditions.join(" AND "):"")+" ORDER BY h.collection"+(collection?"":",m.name")+" LIMIT ?";
      const rows=await this.#tx.query(sql,[...args,limit]);
      for(const row of rows)candidates.push({collection:String(row.collection),kind,name:String(row.name),revision:String(row.revision),payload:""});
    }
    // Names and kinds are canonical ASCII; compare with SQLite BINARY order,
    // not locale-sensitive sorting. Each branch has at most limit identities.
    const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
    candidates.sort((a,b)=>compare(a.collection,b.collection)||compare(a.kind,b.kind)||compare(a.name,b.name));
    const page=candidates.slice(0,limit);
    for(const kind of ["context","rule","section"] as const){
      const batch=page.filter(candidate=>candidate.kind===kind);
      if(!batch.length)continue;
      const [,revisions,entities,id,content]=itemTables[kind];
      const args:SqlValue[]=batch.flatMap(candidate=>[candidate.collection,candidate.name,candidate.revision]);
      const rows=await this.#tx.query("WITH requested(collection,name,revision) AS (VALUES "+
        batch.map(()=>"(?,?,?)").join(",")+") SELECT q.collection,q.name,q.revision,c.content AS payload FROM requested q JOIN "+
        revisions+" r ON r.collection=q.collection AND r.name=q.name AND r.revision=q.revision JOIN "+
        entities+" e ON e.id=r."+id+" JOIN content c ON c.id=e."+content,args);
      const payloads=new Map(rows.map(row=>[JSON.stringify([row.collection,row.name,row.revision]),String(row.payload)]));
      for(const candidate of batch){
        const payload=payloads.get(JSON.stringify([candidate.collection,candidate.name,candidate.revision]));
        if(payload===undefined)throw new Error("Current knowledge payload unavailable.");
        candidate.payload=payload;
      }
    }
    return page;
  }
}
