import { readFileSync } from "node:fs";
import { KnowledgeStore } from "../storage/KnowledgeStore.ts";
import { KnowledgeReadStore } from "../storage/KnowledgeReadStore.ts";
import { KnowledgeSearchStore } from "../storage/KnowledgeSearchStore.ts";
import { BoundedKnowledgeDatabase } from "../storage/BoundedKnowledgeDatabase.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { ToolBoundary } from "./ToolBoundary.ts";

type Identity={principal:string;scopes:readonly string[]};
type Handlers=ConstructorParameters<typeof ToolBoundary>[0];
type Result={markdown:string;isError?:boolean};

/** One application-owned factory, shared by all authenticated requests.
 * ToolBoundary owns scope, request validation, guide consultation and quotas.
 */
export class KnowledgeTools {
  readonly #write:KnowledgeStore;
  readonly #read:KnowledgeReadStore;
  readonly #search:KnowledgeSearchStore;
  readonly #guide:string;
  constructor(database:KnowledgeDatabase){
    const bounded=new BoundedKnowledgeDatabase(database);
    this.#write=new KnowledgeStore(bounded);
    this.#read=new KnowledgeReadStore(bounded);
    this.#search=new KnowledgeSearchStore(bounded);
    this.#guide=readFileSync(new URL("../../guides/search-guide.md",import.meta.url),"utf8");
    if(!this.#guide.trim()||new TextEncoder().encode(this.#guide).length>4096)throw new Error("Invalid search guide.");
  }

  handlersFor(identity:Identity):Handlers{
    const verified={principal:identity.principal,scopes:[...identity.scopes]};
    return new Map<string,Handlers extends ReadonlyMap<string,infer H>?H:never>([
      ["search_guide",()=>({markdown:this.#guide})],
      ["search_knowledge",(args,signal)=>this.#result(()=>this.#search.search(verified,args as Parameters<KnowledgeSearchStore["search"]>[1],signal))],
      ["get_knowledge",(args,signal)=>this.#result(()=>this.#read.read(verified,args as Parameters<KnowledgeReadStore["read"]>[1],signal))],
      ["write_knowledge",(args,signal)=>this.#result(async()=>{
        const written=await this.#write.write(verified,args as Parameters<KnowledgeStore["write"]>[1],signal);
        if(written.unchanged)return "# Unchanged\n- "+written.collection+"@"+written.revision+"\n";
        const pin=(p:{collection:string;kind:string;name:string;revision:string})=>p.collection+"#"+p.kind+"/"+p.name+"@"+p.revision;
        const blocks=["# Written: "+written.collection+"@"+written.revision];
        if(written.changed.length)blocks.push("## Changed\n"+written.changed.map(p=>"- "+pin(p)+" — "+p.bytes+" bytes").join("\n"));
        if(written.removed.length)blocks.push("## Removed\n"+written.removed.map(p=>"- "+pin(p)).join("\n"));
        return blocks.join("\n\n")+"\n";
      })]
      // write_guide is intentionally owned by ToolBoundary and GuideConsultation.
    ]);
  }

  async #result(work:()=>Promise<string>):Promise<Result>{
    try{return {markdown:await work()};}
    catch(error){
      if(error instanceof DOMException&&(error.name==="AbortError"||error.name==="TimeoutError"))throw error;
      if(error instanceof KnowledgeFailure)return {markdown:"# Error: "+error.code+"\n\nProblem: "+error.problem+"\n",isError:true};
      // ToolBoundary sanitizes unexpected failures and records bounded telemetry.
      throw error;
    }
  }
}
