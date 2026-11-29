import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { Pin } from "../knowledge/Reference.ts";
import type { DefinitionFork } from "../write/MutationPlan.ts";

export type WriteReceipt={collection:string;revision:string;unchanged:boolean;changed:readonly (Pin&{bytes:number})[];removed:readonly Pin[];forks:readonly DefinitionFork[]};

/** Render and admit the exact public acknowledgement before publication. */
export class WriteAcknowledgement {
  render(written:WriteReceipt):string{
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
    const markdown=blocks.join("\n\n")+"\n";
    if(new TextEncoder().encode(markdown).length>65536)throw new KnowledgeFailure("RESOURCE_LIMIT","Write acknowledgement exceeds response budget. Submit a smaller mutation.");
    return markdown;
  }
}
