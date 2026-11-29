import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import { randomUUID } from "node:crypto";
import { ItemReader } from "../markdown/ItemReader.ts";
import { ReferenceResolver } from "../knowledge/ReferenceResolver.ts";
import { ReferenceFormat, type Pin, type Reference, type ResolvedItem } from "../knowledge/Reference.ts";
import type { CollectionSnapshot, MutationPlan, DefinitionFork } from "./MutationPlan.ts";
import { RuleValidator } from "../schema/RuleValidator.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import defaultSchema from "../../schemas/default-rule-v1.schema.json" with { type:"json" };

type Item=ReturnType<ItemReader["read"]>["items"][number];
type Source={
  snapshot:(collection:string)=>Promise<CollectionSnapshot|undefined>;
  lookup:(ref:Reference)=>Promise<ResolvedItem|undefined>;
};

/** Plan against one authorized transaction snapshot. No database writes occur here. */
export class MutationPlanner {
  readonly #source:Source;
  readonly #reader=new ItemReader();
  readonly #rules=new RuleValidator();
  readonly #defaultSchema=new StrictJson().encode(defaultSchema);
  constructor(source:Source) { this.#source=source; }

  async plan(request:{operation:"create"|"update"|"replace";markdown?:string;collection?:string;remove?:readonly string[]},includeForks=false):Promise<MutationPlan> {
    let document:ReturnType<ItemReader["read"]>|undefined;
    try{document=request.markdown===undefined?undefined:this.#reader.read(request.markdown,true);}
    catch(error){if(error instanceof KnowledgeFailure)throw error;throw new KnowledgeFailure("VALIDATION_FAILED","Invalid knowledge Markdown. Extract one editable # Collection: block; exclude search, usage, overview and unchanged response blocks. Review the writing guide and correct the definition.");}
    const target=document?.collection??request.collection;
    if(!target || !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:@[A-Za-z0-9_-]+)?$/.test(target)) throw new KnowledgeFailure("INVALID_REQUEST","Invalid collection.");
    const [name,revision]=target.split("@");
    if(request.collection!==undefined && request.collection!==name && request.collection!==target) throw new KnowledgeFailure("INVALID_REQUEST","Collection mismatch.");
    if(!["create","update","replace"].includes(request.operation)) throw new KnowledgeFailure("INVALID_REQUEST","Invalid operation.");
    const current=await this.#source.snapshot(name!);
    const recovery=(message:string,reference?:string)=>new KnowledgeFailure("CONFLICT",message+(reference?" Retrieve "+reference+" before retrying.":""));
    const create=request.operation==="create",replace=request.operation==="replace";
    if(create ? Boolean(current)||Boolean(revision)||!document : !current) throw recovery("Collection state changed.",current?current.name+"@"+current.revision:undefined);
    const remove=request.remove??[];
    if(!document && (request.operation!=="update" || !remove.length)) throw new KnowledgeFailure("INVALID_REQUEST","Markdown required.");
    if(create && remove.length) throw new KnowledgeFailure("INVALID_REQUEST","Create cannot remove sections.");
    if((replace||remove.length) && revision!==current?.revision) throw recovery("Current collection revision required.",current?current.name+"@"+current.revision:undefined);
    if(replace && document?.metadata.selection!=="all") throw new KnowledgeFailure("VALIDATION_FAILED","Replacement requires Selection: all.");
    const items=document?.items??[];
    if(items.length>256 || remove.length>256) throw new KnowledgeFailure("RESOURCE_LIMIT","Mutation item limit exceeded.");
    // Independently detectable definition errors, before resolving any dependencies.
    // Locations are ordinal and never echo untrusted Markdown or stored information.
    const problems:string[]=[];
    let omitted=false;
    const report=(location:string,message:string)=>{
      if(problems.length>=16){omitted=true;return;}
      problems.push(location+": "+message);
    };
    for(const [index,item] of items.entries()){
      const location="Definition "+(index+1)+" ("+item.kind+")";
      const metadata=item.metadata;
      if(!item.dependency&&create&&item.reference.includes("@"))report(location,"Create cannot supply base revisions.");
      if(metadata["keep text"]&&request.operation!=="update")report(location,"Keep text is update-only.");
      if(item.kind==="section"&&!item.dependency&&!item.reference.includes("@")&&!metadata.reuse&&metadata.contexts===undefined&&document?.metadata.contexts===undefined)
        report(location,"Section requires at least one context. Provide Contexts or a collection context default.");
    }
    if(problems.length)throw new KnowledgeFailure("VALIDATION_FAILED",problems.join("\nProblem: ")+(omitted?"\nMore errors not shown.":""));
    // Shared knowledge; write scope is checked by the store.
    let lookups=0;
    const resolver=new ReferenceResolver({
      lookup:async ref=>{
        if(++lookups>4096) throw new KnowledgeFailure("RESOURCE_LIMIT","Mutation lookup limit exceeded.");
        return this.#source.lookup(ref);
      }
    });
    const format=ReferenceFormat.format;
    const key=(ref:Reference)=>format({...ref,revision:undefined});
    const existing=new Map((current?[...current.sections,...current.contexts,...current.rules]:[]).map(pin=>[key(pin),pin]));
    const submitted=new Map<string,{reference:Pin;unchangedStale?:boolean}>();
    const additions:ResolvedItem[]=[];
    const planned=new Map<string,ResolvedItem>();
    const same=(a:ResolvedItem,b:ResolvedItem)=>a.payload===b.payload && a.schemaJson===b.schemaJson &&
      a.contexts.map(format).join(",")===b.contexts.map(format).join(",") && a.rules.map(format).join(",")===b.rules.map(format).join(",");
    // Rule -> context -> section is the domain DAG. Forward references
    // within associations therefore need no recursive mutation planning.
    for(const kind of ["rule","context","section"] as const) {
      for(const item of items.filter(i=>i.kind===kind&&!i.dependency)) {
        try{
        const ref=resolver.parse(item.reference,name!,kind);
        const head=existing.get(key(ref));
        if(create && ref.revision) throw new KnowledgeFailure("VALIDATION_FAILED","Create cannot supply base revisions.");
        if(!ref.revision && head) throw recovery("Existing item requires base revision.",format(head));
        const base=ref.revision?await resolver.resolve(ref):undefined;
        if(ref.revision && !head) throw new KnowledgeFailure("CONFLICT","Item is not current.");
        const candidate=await this.#definition(item,ref,base,resolver,submitted,document?.metadata.contexts,request.operation);
        if(base && same(base,candidate)) {
          const stale=head?.revision!==base.reference.revision;
          if(stale && replace) throw recovery("Replacement requires current item revision.",head?format(head):undefined);
          submitted.set(key(ref),{reference:base.reference,unchangedStale:stale});
          continue;
        }
        if(base && head?.revision!==base.reference.revision) throw recovery("Edited item revision changed.",head?format(head):undefined);
        const pin={...ref,revision:randomUUID()};
        const resolved={...candidate,reference:pin};
        additions.push(resolved);planned.set(format(pin),resolved);
        submitted.set(key(ref),{reference:pin});
        }catch(error){
          // Aggregate only trusted validation failures. Conflicts, missing references,
          // resource exhaustion and unexpected storage failures retain their own codes.
          if(!(error instanceof KnowledgeFailure)||error.code!=="VALIDATION_FAILED")throw error;
          report("Definition "+(items.indexOf(item)+1)+" ("+kind+")",error.problem);
        }
      }
      if(problems.length)throw new KnowledgeFailure("VALIDATION_FAILED",problems.join("\nProblem: ")+(omitted?"\nMore errors not shown.":""));
    }
    // Read-only definitions are checked against exact stored revisions,
    // never published as editable definitions.
    for(const item of items.filter(i=>i.dependency)) {
      const ref=resolver.parse(item.reference,name!,item.kind);
      const base=await resolver.resolve(ref);
      const candidate=await this.#definition(item,ref,base,resolver,new Map(),undefined,"update");
      if(!same(base,candidate)) throw new KnowledgeFailure("VALIDATION_FAILED","Read-only dependency cannot be modified.");
    }
    const removed:Pin[]=[];
    const removedKeys=new Set<string>();
    for(const [index,value] of remove.entries()) {
      try{
      const ref=resolver.parse(value,name!,"section");
      const head=existing.get(key(ref));
      if(!value.includes("#section/") || !ref.revision || ref.collection!==name || !head ||
          head.revision!==ref.revision || removedKeys.has(key(ref)) || submitted.has(key(ref))) throw new KnowledgeFailure("VALIDATION_FAILED","Invalid explicit removal.");
      removedKeys.add(key(ref));removed.push(head);
      }catch(error){
        if(!(error instanceof KnowledgeFailure)||error.code!=="VALIDATION_FAILED")throw error;
        report("Removal "+(index+1),error.problem);
      }
    }
    if(problems.length)throw new KnowledgeFailure("VALIDATION_FAILED",problems.join("\nProblem: ")+(omitted?"\nMore errors not shown.":""));
    const declaredSections=items.filter(i=>i.kind==="section"&&!i.dependency).map(i=>key(resolver.parse(i.reference,name!,"section")));
    if(replace && current!.sections.some(p=>!declaredSections.includes(key(p))&&!removedKeys.has(key(p)))) throw new KnowledgeFailure("VALIDATION_FAILED","Replacement requires explicit removal of omitted sections.");
    const choose=(pin:Pin)=>submitted.get(key(pin))?.unchangedStale?pin:submitted.get(key(pin))?.reference??pin;
    const sections=replace?declaredSections.map(k=>submitted.get(k)!.reference):[
      ...(current?.sections??[]).filter(p=>!removedKeys.has(key(p))).map(choose),
      ...declaredSections.filter(k=>!existing.has(k)).map(k=>submitted.get(k)!.reference)
    ];
    const compose=(kind:"context"|"rule",previous:readonly Pin[])=>[
      ...previous.map(choose),
      ...items.filter(i=>i.kind===kind&&!i.dependency).map(i=>key(resolver.parse(i.reference,name!,kind)))
        .filter(k=>!existing.has(k)).map(k=>submitted.get(k)!.reference)
    ];
    const contexts=compose("context",current?.contexts??[]),rules=compose("rule",current?.rules??[]);
    // Walk the complete proposed graph, including inherited external rules.
    // Validate availability on every retained pin, not merely edited items.
    const visited=new Map<string,ResolvedItem>();
    const verify=async(pin:Pin):Promise<void>=>{
      const id=format(pin);
      if(visited.has(id))return;
      if(visited.size>=4096)throw new KnowledgeFailure("RESOURCE_LIMIT","Mutation dependency limit exceeded.");
      const value=planned.get(id)??await resolver.resolve(pin);
      visited.set(id,value);
      if(value.reference.kind==="section" && !value.contexts.length)throw new KnowledgeFailure("VALIDATION_FAILED","Section requires at least one context.");
      for(const child of [...value.contexts,...value.rules])await verify(child);
    };
    for(const pin of [...sections,...contexts,...rules])await verify(pin);
    const unchanged=Boolean(current)&&!additions.length&&!removed.length&&sections.map(format).join(",")===current!.sections.map(format).join(",");
    // Reuse the already-validated final graph: no additional storage reads.
    const forks:DefinitionFork[]=[];
    if(includeForks&&current){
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
    return {forks,previousRevision:current?.revision,snapshot:{name:name!,revision:unchanged?current!.revision:randomUUID(),sections,contexts,rules},additions,removed,unchanged};
  }

  async #definition(item:Item,ref:Reference,base:ResolvedItem|undefined,resolver:ReferenceResolver,
    submitted:ReadonlyMap<string,{reference:Pin;unchangedStale?:boolean}>,defaults:string|undefined,operation:string):Promise<ResolvedItem> {
    const m=item.metadata;
    const reference={...ref,revision:ref.revision??"planned"};
    let payload=item.payload, schemaJson=item.schemaJson;
    let contexts:readonly Pin[]=[],rules:readonly Pin[]=[];
    if(m["keep text"] && operation!=="update")throw new KnowledgeFailure("VALIDATION_FAILED","Keep text is update-only.");
    if(m["keep text"] || m["already held"]) {
      if(!base)throw new KnowledgeFailure("VALIDATION_FAILED","Exact base required.");
      payload=base.payload;schemaJson=base.schemaJson;
    }
    if(m.reuse || m["same text as"]) {
      const value=m.reuse??m["same text as"]!;
      const kind=value.includes("#section/")?"section":"context";
      const source=await resolver.resolve(resolver.parse(value,ref.collection,kind));
      payload=source.payload;
      if(m.reuse) { contexts=source.contexts;rules=source.rules; }
    }
    if(payload===undefined)throw new KnowledgeFailure("VALIDATION_FAILED","Payload required.");
    if(item.kind==="rule") {
      if(m.schema==="default-v1") schemaJson=this.#defaultSchema;
      else if(m.schema==="inline") {if(!schemaJson)throw new KnowledgeFailure("VALIDATION_FAILED","Inline schema required.");}
      else if(m.schema) schemaJson=(await resolver.resolve(resolver.parse(m.schema,ref.collection,"rule"))).schemaJson;
      if(!schemaJson)throw new KnowledgeFailure("VALIDATION_FAILED","Rule schema unavailable.");
      try{
        if(schemaJson===this.#defaultSchema) payload=this.#rules.decodeDefaultJson(payload).json;
        else payload=this.#rules.decodeCustom(schemaJson,payload).json;
      }catch{
        throw new KnowledgeFailure("VALIDATION_FAILED","Rule payload does not satisfy its schema. Correct the rule JSON or its schema reference.");
      }
    } else if(!m.reuse) {
      const collection=ref.collection;
      if(item.kind==="section")contexts=await resolver.associations({collection,kind:"context",explicit:m.contexts,previous:base?.contexts,defaults,submitted});
      rules=await resolver.associations({collection,kind:"rule",explicit:m.rules,previous:base?.rules,submitted});
    }
    if(new TextEncoder().encode(payload).length>(item.kind==="context"?4096:2048))throw new KnowledgeFailure("RESOURCE_LIMIT","Payload limit exceeded.");
    const result={reference,payload,contexts,rules,...(schemaJson!==undefined?{schemaJson}:{})};
    if(m["already held"] && base && (payload!==base.payload||schemaJson!==base.schemaJson||
      contexts.map(p=>ReferenceFormat.format(p)).join(",")!==base.contexts.map(p=>ReferenceFormat.format(p)).join(",")||
      rules.map(p=>ReferenceFormat.format(p)).join(",")!==base.rules.map(p=>ReferenceFormat.format(p)).join(",")))throw new KnowledgeFailure("VALIDATION_FAILED","Already held cannot change a definition.");
    return result;
  }
}
