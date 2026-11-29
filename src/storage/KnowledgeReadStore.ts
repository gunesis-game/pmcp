import { KnowledgeReader } from "../knowledge/KnowledgeReader.ts";
import { KnowledgeRows } from "./KnowledgeRows.ts";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

/** Read permission and dependency closure are checked inside one database transaction. */
export class KnowledgeReadStore {
  readonly #database:KnowledgeDatabase;
  constructor(database:KnowledgeDatabase){this.#database=database;}

  async read(identity:{principal:string;scopes:readonly string[]},request:Parameters<KnowledgeReader["read"]>[0],signal?:AbortSignal){
    if(!identity.principal||!identity.scopes.includes("pmcp:read"))throw new Error("NOT_FOUND: Knowledge unavailable.");
    return this.#database.transaction(async tx=>{
      const rows=new KnowledgeRows(tx);
      const reader=new KnowledgeReader({
        allowsRead:collection=>rows.allowed(identity.principal,collection,"read"),
        snapshot:(collection,revision)=>rows.snapshot(collection,revision),
        lookup:ref=>rows.lookup(ref)
      });
      return reader.read(request,signal);
    });
  }
}
