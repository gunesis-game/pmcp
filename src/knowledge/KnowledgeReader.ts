import { KnowledgeFailure } from "./KnowledgeFailure.ts";
import { CollectionWriter } from "../markdown/CollectionWriter.ts";
import { ReferenceResolver } from "./ReferenceResolver.ts";
import type { Kind, Pin, Reference, ResolvedItem } from "./Reference.ts";
import type { CollectionSnapshot } from "../write/MutationPlan.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import defaultSchema from "../../schemas/default-rule-v1.schema.json" with {type:"json"};

type Source={
  snapshot:(collection:string,revision?:string)=>Promise<CollectionSnapshot|undefined>;
  lookup:(reference:Reference)=>Promise<ResolvedItem|undefined>;
};
type Selection={collection:string;revision?:string;kind?:Kind;name?:string};
type Request={references:readonly string[];known?:readonly string[];max_bytes?:number;overview?:boolean};
type Document=Parameters<CollectionWriter["write"]>[0];

const name="[a-z0-9]+(?:-[a-z0-9]+)*";
const pattern=new RegExp("^("+name+")(?:#(section|context|rule)/("+name+"))?(?:@([A-Za-z0-9_-]+))?$");

/** Resolve authorized complete selections from one trusted snapshot. */
export class KnowledgeReader {
  readonly #source:Source;
  readonly #writer=new CollectionWriter();
  readonly #defaultSchema=new StrictJson().encode(defaultSchema);
  constructor(source:Source){this.#source=source;}

  async read(request:Request,signal?:AbortSignal):Promise<string>{
    const max=request.max_bytes??16384;
    if(!Number.isSafeInteger(max)||max<1024||max>65536)throw new KnowledgeFailure("INVALID_REQUEST","Invalid max_bytes.");
    if(!Array.isArray(request.references)||!request.references.length||request.references.length>50||
       (request.known!==undefined&&(!Array.isArray(request.known)||request.known.length>256)))throw new KnowledgeFailure("INVALID_REQUEST","Invalid reference count.");
    const selections=request.references.map(value=>this.#parse(value));
    if(request.overview&&selections.some(s=>s.kind))throw new KnowledgeFailure("INVALID_REQUEST","Overview requires collection references.");
    const known=new Set((request.known??[]).map(value=>{
      const parsed=this.#parse(value);
      if(!parsed.revision)throw new KnowledgeFailure("INVALID_REQUEST","Known references require revisions.");
      return value;
    }));
    const snapshots=new Map<string,CollectionSnapshot>();
    const resolved=new Map<string,ResolvedItem>();
    let lookups=0;
    const resolver=new ReferenceResolver({
      lookup:async ref=>{
        signal?.throwIfAborted();
        if(++lookups>1024)throw new KnowledgeFailure("RESOURCE_LIMIT","Retrieval lookup limit exceeded.");
        return this.#source.lookup(ref);
      }
    });
    const format=(ref:Reference)=>resolver.format(ref);
    const snapshot=async(collection:string,revision?:string)=>{
      signal?.throwIfAborted();
      const key=collection+"@"+(revision??"");
      if(!snapshots.has(key)){
        const found=await this.#source.snapshot(collection,revision);
        if(!found||found.name!==collection||(revision&&found.revision!==revision)){
          if(!found&&revision){
            const visible=snapshots.get(collection+"@")??await this.#source.snapshot(collection);
            if(visible?.name===collection)throw new KnowledgeFailure("REVISION_UNAVAILABLE","Requested collection revision unavailable. Retrieve the current collection before retrying.");
          }
          throw new KnowledgeFailure("NOT_FOUND","Knowledge unavailable.");
        }
        snapshots.set(key,found);
      }
      return snapshots.get(key)!;
    };
    const resolve=async(ref:Reference)=>{
      const key=format(ref);
      if(resolved.has(key))return resolved.get(key)!;
      const item=await resolver.resolve(ref);
      resolved.set(key,item);resolved.set(format(item.reference),item);
      return item;
    };
    const groups=new Map<string,{snapshot:CollectionSnapshot;all:boolean;roots:Map<string,Pin>}>();
    const unchanged=new Set<string>();
    const blocks:string[]=[];
    const bytes=(text:string)=>new TextEncoder().encode(text).length;
    const finish=()=>{
      const alternatives=()=>{
        const candidates=new Map<string,number>();
        let examined=0,omitted=false;
        for(const group of groups.values()){
          // A pinned item is rendered against its current collection snapshot.
          const current=snapshots.get(group.snapshot.name+"@");
          if(!current||current.revision!==group.snapshot.revision){omitted=true;continue;}
          for(const pin of group.roots.values()){
            if(examined++>=64){omitted=true;break;}
            signal?.throwIfAborted();
            const selected=new Map<string,ResolvedItem>();
            const collect=(p:Pin)=>{const id=format(p);if(selected.has(id))return;const value=resolved.get(id)!;selected.set(id,value);for(const child of [...value.contexts,...value.rules])collect(child);};
            collect(pin);
            candidates.set(format(pin),bytes(this.renderSelection(current,[pin],selected)));
          }
        }
        const ordered=[...candidates].sort((a,b)=>a[1]-b[1]);
        const fitting=ordered.filter(([,size])=>size<=max);
        const lines:string[]=[];
        for(const [reference,size] of fitting.slice(0,8)){
          const line="- "+reference+" — "+size+" bytes";
          if(bytes([...lines,line].join("\n"))>3072){omitted=true;break;}
          lines.push(line);
        }
        if(fitting.length>lines.length)omitted=true;
        if(lines.length)return "\n\n## Available selections\n"+lines.join("\n")+(omitted?"\nMore selections not shown.":"");
        if(ordered.length)return "\nNo examined complete selection fits. Smallest measured selection: "+ordered[0]![1]+" bytes."+(omitted?" Other selections were not measured.":"");
        return "\nNo smaller complete selections measured. Request a collection overview or increase max_bytes.";
      };
      signal?.throwIfAborted();
      const output=[...(unchanged.size?["# Unchanged\n"+[...unchanged].map(x=>"- "+x).join("\n")]:[]),...blocks].join("\n\n")+"\n";
      const actual=bytes(output);
      if(actual>max)throw new KnowledgeFailure("RESPONSE_LIMIT","Actual: "+actual+" bytes. Limit: "+max+" bytes. Request smaller complete selections."+alternatives());
      return output;
    };
    for(const selection of selections){
      const s=await snapshot(selection.collection,selection.kind?undefined:selection.revision);
      const roots=selection.kind?[await (async()=>{
        const reference={collection:selection.collection,kind:selection.kind!,name:selection.name!,revision:selection.revision};
        try{return (await resolve(reference)).reference;}
        catch(error){
          if(error instanceof KnowledgeFailure&&error.code==="NOT_FOUND"&&selection.revision&&
            [...s.sections,...s.contexts,...s.rules].some(pin=>pin.kind===selection.kind&&pin.name===selection.name&&pin.collection===selection.collection)){
            throw new KnowledgeFailure("REVISION_UNAVAILABLE","Requested item revision unavailable. Retrieve the current item before retrying.");
          }
          throw error;
        }
      })()]:[...s.sections,...s.contexts,...s.rules];
      // Resolve the complete dependency closure even for known declarations.
      const closure=new Map<string,ResolvedItem>();
      const visit=async(pin:Pin):Promise<void>=>{
        const key=format(pin);
        if(closure.has(key))return;
        if(closure.size>=1024)throw new KnowledgeFailure("RESOURCE_LIMIT","Retrieval dependency limit exceeded.");
        const item=await resolve(pin);
        closure.set(key,item);
        if(pin.kind==="section"&&!item.contexts.length)throw new KnowledgeFailure("NOT_FOUND","Knowledge unavailable.");
        for(const child of [...item.contexts,...item.rules])await visit(child);
      };
      for(const root of roots)await visit(root);
      const exact=selection.kind?format(roots[0]!):s.name+"@"+s.revision;
      if(request.overview){
        const awaitCurrentRevision=selection.revision?(await snapshot(selection.collection)).revision:s.revision;
        const escape=(text:string)=>text.replace(/\\/g,"\\\\").replace(/\|/g,"\\|").replace(/[\r\n]/g," ").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/`/g,"&#96;").replace(/\*/g,"&#42;").replace(/_/g,"&#95;").replace(/\[/g,"&#91;").replace(/\]/g,"&#93;");
        blocks.push("# Overview: "+exact+"\n\n| Reference | Revision | Excerpt | Resolved bytes |\n| --- | --- | --- | ---: |\n"+
          roots.map(pin=>"| "+escape(format({...pin,revision:undefined}))+" | "+escape(pin.revision)+" | "+escape([...closure.get(format(pin))!.payload].slice(0,160).join(""))+" | "+(()=>{
            const selected=new Map<string,ResolvedItem>();
            const collect=(p:Pin)=>{const id=format(p);if(selected.has(id))return;const value=closure.get(id)!;selected.set(id,value);for(const child of [...value.contexts,...value.rules])collect(child);};
            collect(pin);
            // Historical overview membership may differ from the current standalone read.
            if(selection.revision&&s.revision!==(awaitCurrentRevision??""))return "unknown";
            return bytes(this.renderSelection(s,[pin],selected));
          })()+" |").join("\n"));
        continue;
      }
      if(known.has(exact)){unchanged.add(exact);continue;}
      const groupKey=s.name+"@"+s.revision;
      let group=groups.get(groupKey);
      if(!group){group={snapshot:s,all:false,roots:new Map()};groups.set(groupKey,group);}
      if(!selection.kind)group.all=true;
      for(const root of roots)group.roots.set(format(root),root);
    }
    // Expand explicit possession declarations through exact, verified dependency
    // graphs already resolved for this request. Never resolve unrelated known
    // declarations or infer possession from a name or a newer revision.
    const held=new Set(known);
    const markHeld=(pin:Pin)=>{
      const id=format(pin);
      const value=resolved.get(id);
      if(!value)return;
      held.add(id);
      for(const child of [...value.contexts,...value.rules]){
        if(!held.has(format(child)))markHeld(child);
      }
    };
    for(const value of resolved.values())if(known.has(format(value.reference)))markHeld(value.reference);
    for(const s of snapshots.values()){
      if(known.has(s.name+"@"+s.revision)){
        for(const root of [...s.sections,...s.contexts,...s.rules])markHeld(root);
      }
    }
    for(const group of groups.values()){
      const s=group.snapshot;
      const items=new Map<string,ResolvedItem>();
      const visit=async(pin:Pin):Promise<void>=>{
        const key=format(pin);if(items.has(key))return;
        const value=await resolve(pin);items.set(key,value);
        for(const child of [...value.contexts,...value.rules])await visit(child);
      };
      for(const root of group.roots.values())await visit(root);
      blocks.push(this.renderSelection(s,[...group.roots.values()],items,group.all,held).trimEnd());
    }
    return finish();
  }

  /** Render a previously resolved complete selection using exactly the read wire format. */
  renderSelection(s:CollectionSnapshot,roots:readonly Pin[],items:ReadonlyMap<string,ResolvedItem>,all=false,known:ReadonlySet<string>=new Set()):string{
    const format=(ref:Reference)=>ref.collection+"#"+ref.kind+"/"+ref.name+(ref.revision?"@"+ref.revision:"");
      const local=new Set([...s.sections,...s.contexts,...s.rules].map(format));
      const ordered=[...s.sections,...s.contexts,...s.rules].map(format).filter(key=>items.has(key));
      const order=[...ordered,...[...items.keys()].filter(key=>!local.has(key))];
      const lexical:Document["items"]=order.map(key=>{
        const item=items.get(key)!,pin=item.reference,dependency=!local.has(key);
        const metadata:Record<string,string>={};
        const association=(p:Pin)=>p.collection===s.name?p.name+"@"+p.revision:format(p);
        if(pin.kind==="section")metadata.contexts=item.contexts.map(association).join(", ");
        if(pin.kind!=="rule")metadata.rules=item.rules.length?item.rules.map(association).join(", "):"none";
        if(pin.kind==="rule")metadata.schema=item.schemaJson===this.#defaultSchema?"default-v1":key;
        // Explicit exact known declarations only; no inferred possession from summaries.
        const held=known.has(key);
        if(held)metadata["already held"]="true";
        return {kind:pin.kind,reference:dependency?key:pin.name+"@"+pin.revision,dependency,metadata,...(!held?{payload:item.payload}:{})};
      });
      const selection=all?"all":roots.map(p=>p.kind+"/"+p.name).filter((v,i,a)=>a.indexOf(v)===i).join(", ");
    return this.#writer.write({collection:s.name+"@"+s.revision,metadata:{selection},items:lexical});
  }

  #parse(value:string):Selection{
    const match=typeof value==="string"&&value.length<=1024?pattern.exec(value):null;
    if(!match)throw new KnowledgeFailure("INVALID_REQUEST","Use lowercase kebab-case knowledge references.");
    return {collection:match[1]!,kind:match[2] as Kind|undefined,name:match[3],revision:match[4]};
  }
}
