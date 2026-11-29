import { KnowledgeSearch } from "../knowledge/KnowledgeSearch.ts";
import { SearchCursor } from "../knowledge/SearchCursor.ts";
import { KnowledgeSearchRows } from "./KnowledgeSearchRows.ts";
import { KnowledgeRows } from "./KnowledgeRows.ts";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

/** Search cursor state is local and ephemeral; permissions are checked anew per page. */
export class KnowledgeSearchStore {
  readonly #database:KnowledgeDatabase;
  readonly #cursors=new SearchCursor();
  constructor(database:KnowledgeDatabase){this.#database=database;}
  async search(identity:{principal:string;scopes:readonly string[]},request:Parameters<KnowledgeSearch["search"]>[1],signal?:AbortSignal){
    if(!identity.principal||!identity.scopes.includes("pmcp:read"))throw new Error("NOT_FOUND: Knowledge unavailable.");
    return this.#database.transaction(async tx=>{
      const rows=new KnowledgeRows(tx),searchRows=new KnowledgeSearchRows(tx);
      return new KnowledgeSearch({
        candidates:(filters,after,limit)=>searchRows.candidates(identity.principal,filters,after,limit),
        allowsRead:collection=>rows.allowed(identity.principal,collection,"read"),
        lookup:ref=>rows.lookup(ref)
      },this.#cursors).search(identity.principal,request,signal);
    });
  }
}
