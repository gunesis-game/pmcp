import { MutationPlanner } from "../write/MutationPlanner.ts";
import { KnowledgeRows } from "./KnowledgeRows.ts";
import { KnowledgePublisher } from "./KnowledgePublisher.ts";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

type Identity={principal:string;scopes:readonly string[]};
type Request=Parameters<MutationPlanner["plan"]>[0];

/** The plan cannot escape its scope-gated write transaction before publication. */
export class KnowledgeStore {
  readonly #database:KnowledgeDatabase;
  constructor(database:KnowledgeDatabase){this.#database=database;}

  async write(identity:Identity,request:Request,signal?:AbortSignal){
    if(!identity.principal || !identity.scopes.includes("pmcp:write"))throw new Error("FORBIDDEN: Write scope required.");
    return this.#database.transaction(async tx=>{
      signal?.throwIfAborted();
      const rows=new KnowledgeRows(tx);
      const planner=new MutationPlanner({
        snapshot:collection=>rows.snapshot(collection),
        lookup:reference=>rows.lookup(reference)
      });
      const plan=await planner.plan(request);
      signal?.throwIfAborted();
      await new KnowledgePublisher(tx).publish(plan);
      signal?.throwIfAborted();
      // Do not expose resolved payloads or dependency details to write-only callers.
      return {collection:plan.snapshot.name,revision:plan.snapshot.revision,unchanged:plan.unchanged,
        changed:plan.additions.map(item=>({...item.reference,bytes:new TextEncoder().encode(item.payload).length})),removed:plan.removed};
    });
  }
}
