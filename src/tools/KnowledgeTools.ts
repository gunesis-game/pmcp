import { readFileSync } from "node:fs";
import { KnowledgeStore } from "../storage/KnowledgeStore.ts";
import { BoundedKnowledgeDatabase } from "../storage/BoundedKnowledgeDatabase.ts";
import type { KnowledgeDatabase } from "../storage/KnowledgeTransaction.ts";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { ToolBoundary } from "./ToolBoundary.ts";

type Identity={principal:string;scopes:readonly string[]};
type Handlers=ConstructorParameters<typeof ToolBoundary>[0];
type Result={markdown:string;isError?:boolean};

/** One application-owned factory, shared by all authenticated requests.
 * ToolBoundary owns scope, request validation, and quotas.
 */
export class KnowledgeTools {
  readonly #store:KnowledgeStore;
  readonly #searchGuide:string;
  readonly #writeGuide:string;
  constructor(database:KnowledgeDatabase){
    const bounded=new BoundedKnowledgeDatabase(database);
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
      ["write_knowledge",(args,signal)=>this.#result(async()=>{
        const written=await this.#store.write(verified,args as Parameters<KnowledgeStore["write"]>[1],signal);
        if(written.unchanged)return "# Unchanged\n- "+written.collection+"@"+written.revision+"\n";
        const pin=(p:{collection:string;kind:string;name:string;revision:string})=>p.collection+"#"+p.kind+"/"+p.name+"@"+p.revision;
        const blocks=["# Written: "+written.collection+"@"+written.revision];
        if(written.changed.length)blocks.push("## Changed\n"+written.changed.map(p=>"- "+pin(p)+" — "+p.bytes+" bytes").join("\n"));
        if(written.removed.length)blocks.push("## Removed\n"+written.removed.map(p=>"- "+pin(p)).join("\n"));
        if(written.forks.length){
          const lines:string[]=[];
          const describe=(label:string,count:number,items:readonly Parameters<typeof pin>[0][])=>label+": "+count+(items.length?" ("+items.map(pin).join(", ")+(count>items.length?", more not shown":"")+")":"");
          for(const fork of written.forks){
            const entry=["- "+pin(fork.previous)+" -> "+pin(fork.current),
              "  "+describe("Updated sections",fork.updatedCount,fork.updated),
              "  "+describe("Sections retaining previous revision in this collection",fork.retainedCount,fork.retained),
              "  Other collections unchanged.",
              "  Discover remaining usage: "+JSON.stringify({where_used:pin(fork.previous),scope:[written.collection]})].join("\n");
            if(new TextEncoder().encode([...lines,entry].join("\n")).length>8192){lines.push("- More forks not shown. Use usage discovery for changed shared definitions.");break;}
            lines.push(entry);
          }
          blocks.push("## Forked\n"+lines.join("\n"));
          const suggestions:string[]=[];
          for(const fork of written.forks)for(const snippet of fork.suggestions){
            const entry="For "+pin(fork.previous)+" -> "+pin(fork.current)+":\n\n```markdown\n"+snippet+"```";
            if(new TextEncoder().encode([...suggestions,entry].join("\n\n")).length<=4096)suggestions.push(entry);
          }
          if(suggestions.length)blocks.push("## Suggested rebinds\nSubmit each snippet separately with operation update after reviewing current revisions. Context edits create a new context revision; explicitly rebind selected sections afterward. Use usage discovery for additional or historical consumers.\n\n"+suggestions.join("\n\n"));
        }
        return blocks.join("\n\n")+"\n";
      })]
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
      if(error instanceof KnowledgeFailure)return {markdown:"# Error: "+error.code+"\n\nProblem: "+error.problem+"\n",isError:true};
      // ToolBoundary sanitizes unexpected failures and records bounded telemetry.
      throw error;
    }
  }
}
