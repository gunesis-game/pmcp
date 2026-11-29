import type { WriteReceipt } from "../tools/WriteAcknowledgement.ts";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import { KnowledgeReader } from "../knowledge/KnowledgeReader.ts";
import { KnowledgeSearch } from "../knowledge/KnowledgeSearch.ts";
import { SearchCursor } from "../knowledge/SearchCursor.ts";
import { KnowledgeSearchRows } from "./KnowledgeSearchRows.ts";
import { MutationPlanner } from "../write/MutationPlanner.ts";
import { KnowledgeRows } from "./KnowledgeRows.ts";
import { KnowledgePublisher } from "./KnowledgePublisher.ts";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

type Identity={principal:string;scopes:readonly string[]};
type Request=Parameters<MutationPlanner["plan"]>[0];

/** One shared knowledge repository; every operation owns its transaction and scope check. */
export class KnowledgeStore {
  readonly #database:KnowledgeDatabase;
  readonly #cursors=new SearchCursor();
  constructor(database:KnowledgeDatabase){this.#database=database;}

  async write(identity:Identity,request:Request,signal?:AbortSignal):Promise<WriteReceipt>;
  async write<T>(identity:Identity,request:Request,signal:AbortSignal|undefined,prepare:(receipt:WriteReceipt)=>T):Promise<T>;
  async write<T>(identity:Identity,request:Request,signal?:AbortSignal,prepare?:(receipt:WriteReceipt)=>T):Promise<WriteReceipt|T>{
    if(!identity.principal || !identity.scopes.includes("pmcp:write"))throw new Error("FORBIDDEN: Write scope required.");
    return this.#database.transaction(async tx=>{
      signal?.throwIfAborted();
      const rows=new KnowledgeRows(tx);
      const planner=new MutationPlanner({
        snapshot:collection=>rows.snapshot(collection),
        lookup:reference=>rows.lookup(reference)
      });
      const plan=await planner.plan(request,identity.scopes.includes("pmcp:read")).catch(error=>{
        // Write scope alone never authorizes disclosure of stored revision pins.
        if(error instanceof KnowledgeFailure&&error.code==="CONFLICT"&&!identity.scopes.includes("pmcp:read")){
          throw new KnowledgeFailure("CONFLICT","Collection or item revision conflict. Obtain current knowledge through an authorized reader before retrying.");
        }
        throw error;
      });
      // Do not expose resolved payloads or dependency details to write-only callers.
      const receipt:WriteReceipt={collection:plan.snapshot.name,revision:plan.snapshot.revision,unchanged:plan.unchanged,
        changed:plan.additions.map(item=>({...item.reference,bytes:new TextEncoder().encode(item.payload).length})),removed:plan.removed,forks:plan.forks??[]};
      const response=prepare?prepare(receipt):receipt;
      signal?.throwIfAborted();
      await new KnowledgePublisher(tx).publish(plan);
      signal?.throwIfAborted();
      return response;
    },signal);
  }

  async read(identity:{principal:string;scopes:readonly string[]},request:Parameters<KnowledgeReader["read"]>[0],signal?:AbortSignal){
    if(!identity.principal||!identity.scopes.includes("pmcp:read"))throw new Error("NOT_FOUND: Knowledge unavailable.");
    return this.#database.transaction(async tx=>{
      const rows=new KnowledgeRows(tx);
      const reader=new KnowledgeReader({
        snapshot:(collection,revision)=>rows.snapshot(collection,revision),
        lookup:ref=>rows.lookup(ref)
      });
      return reader.read(request,signal);
    },signal,"read");
  }

  async search(identity:{principal:string;scopes:readonly string[]},request:Parameters<KnowledgeSearch["search"]>[1],signal?:AbortSignal){
    if(!identity.principal||!identity.scopes.includes("pmcp:read"))throw new Error("NOT_FOUND: Knowledge unavailable.");
    return this.#database.transaction(async tx=>{
      const rows=new KnowledgeRows(tx),searchRows=new KnowledgeSearchRows(tx);
      return new KnowledgeSearch({
        candidates:(filters,after,limit)=>searchRows.candidates(filters,after,limit),
        snapshot:collection=>rows.snapshot(collection),
        lookup:ref=>rows.lookup(ref)
      },this.#cursors).search(identity.principal,request,signal);
    },signal,"read");
  }
}
