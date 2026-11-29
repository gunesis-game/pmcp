import type { DatabaseConsumptionBudget } from "../storage/DatabaseConsumptionBudget.ts";
import { WriteAcknowledgement } from "./WriteAcknowledgement.ts";
import { readFileSync } from "node:fs";
import { KnowledgeStore } from "../storage/KnowledgeStore.ts";
import { BoundedKnowledgeDatabase } from "../storage/BoundedKnowledgeDatabase.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { ToolBoundary } from "./ToolBoundary.ts";

type Identity={principal:string;scopes:readonly string[]};
type Handlers=ConstructorParameters<typeof ToolBoundary>[0];
type Result={markdown:string;isError?:boolean;failureCode?:KnowledgeFailure["code"]};

/** One application-owned factory, shared by all authenticated requests.
 * ToolBoundary owns scope, request validation, and quotas.
 */
export class KnowledgeTools {
  readonly #store:KnowledgeStore;
  readonly #searchGuide:string;
  readonly #writeGuide:string;
  constructor(database:KnowledgeDatabase,consumption?:DatabaseConsumptionBudget){
    const bounded=new BoundedKnowledgeDatabase(database,undefined,consumption);
    this.#store=new KnowledgeStore(bounded);
    this.#searchGuide=this.#loadGuide("search-guide");
    this.#writeGuide=this.#loadGuide("write-guide");
  }

  handlersFor(identity:Identity):Handlers{
    const verified={principal:identity.principal,scopes:[...identity.scopes]};
    return new Map<string,Handlers extends ReadonlyMap<string,infer H>?H:never>([
      ["search_guide",()=>({markdown:this.#searchGuide})],
      ["write_guide",()=>({markdown:this.#writeGuide})],
      ["search_knowledge",(args,signal)=>this.#result(()=>this.#store.search(verified,args as Parameters<KnowledgeStore["search"]>[1],signal))],
      ["get_knowledge",(args,signal)=>this.#result(()=>this.#store.read(verified,args as Parameters<KnowledgeStore["read"]>[1],signal))],
      ["write_knowledge",(args,signal)=>this.#result(()=>this.#store.write(verified,args as Parameters<KnowledgeStore["write"]>[1],signal,receipt=>new WriteAcknowledgement().render(receipt)))]
    ]);
  }

  #loadGuide(name:string){
    const guide=readFileSync(new URL("../../guides/"+name+".md",import.meta.url),"utf8");
    if(!guide.trim()||new TextEncoder().encode(guide).length>4096)throw new Error("Invalid guide.");
    return guide;
  }

  async #result(work:()=>Promise<string>):Promise<Result>{
    try{return {markdown:await work()};}
    catch(error){
      if(error instanceof DOMException&&(error.name==="AbortError"||error.name==="TimeoutError"))throw error;
      if(error instanceof KnowledgeFailure)return {markdown:"# Error: "+error.code+"\n\nProblem: "+error.problem+"\n",isError:true,failureCode:error.code};
      // ToolBoundary sanitizes unexpected failures and records bounded telemetry.
      throw error;
    }
  }
}
