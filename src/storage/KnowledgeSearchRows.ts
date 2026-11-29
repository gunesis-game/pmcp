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
    if(filters.where_used)return this.#usage(filters,after,limit);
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

  async #usage(filters:SearchFilters,after:SearchPosition|undefined,limit:number):Promise<Candidate[]>{
    const target=/^([a-z0-9-]+)#(context|rule|section)\/([a-z0-9-]+)(?:@([A-Za-z0-9_-]+))?$/.exec(filters.where_used??"");
    if(!target)throw new Error("Invalid usage target.");
    if(target[2]==="section")return [];
    const selected=filters.kinds??kinds;
    const args:SqlValue[]=[];
    const predicate=(alias:string)=>{
      args.push(target[1],target[3]);
      if(target[4])args.push(target[4]);
      return alias+".target_collection=? AND "+alias+".target_name=?"+(target[4]?" AND "+alias+".target_revision=?":"");
    };
    const direct=(table:string)=>"SELECT p.collection,p.name,p.revision FROM "+table+" p WHERE "+predicate("p");
    const context=target[2]==="rule"?direct("context_rule_pins"):undefined;
    const sections=target[2]==="context"?direct("section_context_pins"):
      direct("section_rule_pins")+" UNION SELECT s.collection,s.name,s.revision FROM context_rule_pins p JOIN section_context_pins s ON s.target_collection=p.collection AND s.target_name=p.name AND s.target_revision=p.revision WHERE "+predicate("p");
    const ctes=[...(context?["used_contexts AS ("+context+")"]:[]),"used_sections AS ("+sections+")"];
    const branches:string[]=[];
    const membership=(kind:"section"|"context")=>"SELECT h.collection,'"+kind+"' AS kind,m.name,m.revision FROM used_"+kind+"s u JOIN collection_heads h ON h.collection=u.collection JOIN "+itemTables[kind][0]+" m ON m.collection=h.collection AND m.collection_revision=h.revision AND m.name=u.name AND m.revision=u.revision";
    if(selected.includes("section"))branches.push(membership("section"));
    if(context&&selected.includes("context"))branches.push(membership("context"));
    if(selected.includes("collection")){
      const members=[membership("section"),...(context?[membership("context")]:[])];
      branches.push("SELECT DISTINCT h.collection,'collection' AS kind,'' AS name,h.revision FROM ("+members.join(" UNION ALL ")+") u JOIN collection_heads h ON h.collection=u.collection");
    }
    if(!branches.length)return [];
    const conditions:string[]=[];
    if(filters.scope?.length){
      conditions.push("collection IN ("+filters.scope.map(()=>"?").join(",")+")");args.push(...filters.scope);
    }
    if(after){conditions.push("(collection,kind,name)>(?,?,?)");args.push(after.collection,after.kind,after.name);}
    const sql="WITH "+ctes.join(",")+" SELECT collection,kind,name,revision FROM ("+branches.join(" UNION ALL ")+")"+
      (conditions.length?" WHERE "+conditions.join(" AND "):"")+" ORDER BY collection,kind,name LIMIT ?";
    const rows=await this.#tx.query(sql,[...args,limit]);
    return rows.map(row=>({collection:String(row.collection),kind:String(row.kind),name:String(row.name),revision:String(row.revision),payload:""}));
  }
}
