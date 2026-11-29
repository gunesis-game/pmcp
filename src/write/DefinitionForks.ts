import { ReferenceFormat, type CollectionSnapshot, type Pin, type Reference, type ResolvedItem } from "../knowledge/Reference.ts";
import type { DefinitionFork } from "./MutationPlan.ts";

/** Describe definition forks from an already validated mutation graph, without storage reads. */
export class DefinitionForks {
  describe(current:CollectionSnapshot,additions:readonly ResolvedItem[],sections:readonly Pin[],contexts:readonly Pin[],visited:ReadonlyMap<string,ResolvedItem>):DefinitionFork[]{
    const name=current.name;
    const format=ReferenceFormat.format;
    const key=(ref:Reference)=>format({...ref,revision:undefined});
    const existing=new Map([...current.sections,...current.contexts,...current.rules].map(pin=>[key(pin),pin]));
    // Reuse the already-validated final graph: no additional storage reads.
    const forks:DefinitionFork[]=[];
    {
      const changedDefinitions=additions.filter(item=>item.reference.kind!=="section"&&existing.has(key(item.reference)));
      const oldSections=new Map(current.sections.map(pin=>[key(pin),pin]));
      for(const definition of changedDefinitions){
        const next=definition.reference,previous=existing.get(key(next))!;
        const uses=(section:Pin,target:Pin)=>{
          const item=visited.get(format(section))!;
          const exact=format(target);
          if([...item.contexts,...item.rules].some(pin=>format(pin)===exact))return true;
          return target.kind==="rule"&&item.contexts.some(context=>visited.get(format(context))!.rules.some(rule=>format(rule)===exact));
        };
        const updated:Pin[]=[],retained:Pin[]=[];
        let updatedCount=0,retainedCount=0;
        for(const section of sections){
          if(uses(section,previous)){retainedCount++;if(retained.length<8)retained.push(section);}
          if(uses(section,next)&&oldSections.get(key(section))?.revision!==section.revision){updatedCount++;if(updated.length<8)updated.push(section);}
        }
        const suggestions:string[]=[];
        const seenTargets=new Set<string>();
        const propose=(target:Pin)=>{
          const exact=format(target);
          if(seenTargets.has(exact)||suggestions.length>=4)return;
          if(target.collection!==name)return;
          if(target.kind==="context"&&!contexts.some(pin=>format(pin)===exact))return;
          const item=visited.get(exact)!;
          const rewrite=(pins:readonly Pin[])=>[...new Set(pins.map(pin=>format(pin)===format(previous)?format(next):format(pin)))].join(", ")||"none";
          const heading=target.kind==="section"?"Section":"Context";
          const snippet=["# Collection: "+name,"","## "+heading+": "+target.name+"@"+target.revision,
            ...(target.kind==="section"?["Contexts: "+rewrite(item.contexts)]:[]),
            "Rules: "+rewrite(item.rules),"Keep text: true"].join("\n")+"\n";
          if(new TextEncoder().encode(snippet).length>2048)return;
          seenTargets.add(exact);suggestions.push(snippet);
        };
        for(const section of retained){
          const item=visited.get(format(section))!;
          if([...item.contexts,...item.rules].some(pin=>format(pin)===format(previous)))propose(section);
          if(previous.kind==="rule")for(const context of item.contexts){
            if(visited.get(format(context))!.rules.some(pin=>format(pin)===format(previous)))propose(context);
          }
        }
        forks.push({previous,current:next,updated,retained,updatedCount,retainedCount,suggestions});
      }
    }
    return forks;
  }
}
