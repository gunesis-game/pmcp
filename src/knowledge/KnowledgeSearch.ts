import { KnowledgeReader } from "./KnowledgeReader.ts";
import type { CollectionSnapshot } from "../write/MutationPlan.ts";
import { KnowledgeFailure } from "./KnowledgeFailure.ts";
import { SearchCursor } from "./SearchCursor.ts";
import type { SearchFilters, SearchPosition } from "./SearchCursor.ts";
import type { Pin, Reference, ResolvedItem } from "./Reference.ts";
import { ReferenceResolver } from "./ReferenceResolver.ts";

type Candidate=SearchPosition & {revision:string;payload:string};
type Source={
  candidates:(filters:SearchFilters,after:SearchPosition|undefined,limit:number)=>Promise<readonly Candidate[]>;
  lookup:(reference:Reference)=>Promise<ResolvedItem|undefined>;
  snapshot?:(collection:string)=>Promise<CollectionSnapshot|undefined>;
};

const name="[a-z0-9]+(?:-[a-z0-9]+)*";
const usagePattern=new RegExp("^("+name+")#(context|rule|section)/("+name+")(?:@([A-Za-z0-9_-]+))?$");

/** Scope-gated, bounded discovery. No semantic inference or paid search services. */
export class KnowledgeSearch {
  readonly #source:Source;
  readonly #cursors:SearchCursor;
  constructor(source:Source,cursors:SearchCursor){this.#source=source;this.#cursors=cursors;}

  async search(principal:string,request:SearchFilters & {cursor?:string},signal?:AbortSignal):Promise<string>{
    const {cursor,...provided}=request;
    const resumed=cursor?this.#cursors.resume(principal,cursor,provided):undefined;
    const filters=resumed?.filters??{...provided,limit:provided.limit??10,kinds:provided.kinds??["collection","section","context","rule"]};
    const limit=filters.limit??10;
    if(!Number.isSafeInteger(limit)||limit<1||limit>50|| (filters.query?.length??0)>2048||(filters.scope?.length??0)>50)throw new KnowledgeFailure("INVALID_REQUEST","Invalid search limits.");
    if(filters.query!==undefined&&filters.where_used!==undefined)throw new KnowledgeFailure("INVALID_REQUEST","Use query or where_used.");
    const target=filters.where_used?usagePattern.exec(filters.where_used):null;
    if(filters.where_used&&!target)throw new KnowledgeFailure("INVALID_REQUEST","Invalid usage reference.");
    const resolver=new ReferenceResolver({lookup:r=>this.#source.lookup(r)});
    const cache=new Map<string,ResolvedItem>();
    const snapshots=new Map<string,CollectionSnapshot|undefined>();
    const renderer=new KnowledgeReader({snapshot:async()=>undefined,lookup:r=>this.#source.lookup(r)});
    let lookups=0;
    const closure=async(pin:Pin,visited:Map<string,ResolvedItem>):Promise<boolean>=>{
      const key=resolver.format(pin);
      if(visited.has(key))return true;
      if(visited.size>=256)throw new KnowledgeFailure("RESOURCE_LIMIT","Search dependency limit exceeded.");
      signal?.throwIfAborted();
      let item=cache.get(key);
      if(!item){
        if(++lookups>512)throw new KnowledgeFailure("RESOURCE_LIMIT","Search lookup limit exceeded.");
        item=await this.#source.lookup(pin);
        if(!item||resolver.format(item.reference)!==key)return false;
        cache.set(key,item);
      }
      visited.set(key,item);
      for(const child of [...item.contexts,...item.rules])if(!await closure(child,visited))return false;
      return true;
    };
    const matches=(p:Pin)=>Boolean(target&&p.collection===target[1]&&p.kind===target[2]&&p.name===target[3]&&(!target[4]||p.revision===target[4]));
    const heading=target?"# Usage: "+filters.where_used:"# Search results";
    const blocks:string[]=[];
    const query=filters.query?.toLowerCase()??"";
    const candidates=await this.#source.candidates(filters,resumed?.position,129);
    let position=resumed?.position,more=false;
    for(const [index,candidate] of candidates.entries()){
      signal?.throwIfAborted();
      if(index>=128){more=true;break;}
      const reference=candidate.kind==="collection"?candidate.collection:candidate.collection+"#"+candidate.kind+"/"+candidate.name;
      const matching=!query||(reference+" "+candidate.payload).toLowerCase().includes(query);
      if(blocks.length>=limit&&matching){more=true;break;}
      position={collection:candidate.collection,kind:candidate.kind,name:candidate.name};
      if(!matching)continue;
      if(candidate.kind==="collection"){
        if(!target){
          let size:string|number="unknown",description="";
          if(this.#source.snapshot){
            if(!snapshots.has(candidate.collection))snapshots.set(candidate.collection,await this.#source.snapshot(candidate.collection));
            const snapshot=snapshots.get(candidate.collection);
            if(snapshot&&snapshot.revision===candidate.revision){
              const roots=[...snapshot.sections,...snapshot.contexts,...snapshot.rules];
              const visited=new Map<string,ResolvedItem>();
              // Optional sizing must not exhaust the shared lookup budget.
              let complete=roots.length<=32&&lookups<=384;
              const boundedVisit=async(pin:Pin):Promise<boolean>=>{
                const id=resolver.format(pin);
                if(visited.has(id))return true;
                if(visited.size>=64||lookups>=384)return false;
                signal?.throwIfAborted();
                let item=cache.get(id);
                if(!item){lookups++;item=await this.#source.lookup(pin);if(!item||resolver.format(item.reference)!==id)return false;cache.set(id,item);}
                if(pin.kind==="section"&&!item.contexts.length)return false;
                visited.set(id,item);
                for(const child of [...item.contexts,...item.rules])if(!await boundedVisit(child))return false;
                return true;
              };
              if(complete)for(const root of roots)if(!await boundedVisit(root)){complete=false;break;}
              if(complete){
                size=new TextEncoder().encode(renderer.renderSelection(snapshot,roots,visited,true)).length;
                const payload=snapshot.sections.map(pin=>visited.get(resolver.format(pin))?.payload).find(value=>value?.trim());
                if(payload)description=[...payload.replace(/[\r\n\t]+/g," ")].slice(0,160).join("").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/[\\`*_[\]#]/g,m=>"&#"+m.charCodeAt(0)+";");
              }
            }
          }
          blocks.push("## Result: "+reference+"\nRevision: "+candidate.revision+"\nBytes: "+size+(description?"\n\n"+description:""));
        }else if(this.#source.snapshot){
          if(!snapshots.has(candidate.collection))snapshots.set(candidate.collection,await this.#source.snapshot(candidate.collection));
          const snapshot=snapshots.get(candidate.collection);
          if(snapshot&&snapshot.revision===candidate.revision){
            const visited=new Map<string,ResolvedItem>();
            let used=false;
            // Only actual associations count, not membership of the target itself.
            for(const root of [...snapshot.sections,...snapshot.contexts,...snapshot.rules]){
              if(!await closure(root,visited))throw new KnowledgeFailure("NOT_FOUND","Referenced knowledge unavailable.");
              if([...visited.values()].some(value=>[...value.contexts,...value.rules].some(matches))){used=true;break;}
            }
            if(used)blocks.push("## Used by: "+candidate.collection+"@"+candidate.revision+"\nInspect item usage for direct and inherited associations.");
          }
        }
        continue;
      }
      const pin={collection:candidate.collection,kind:candidate.kind as Pin["kind"],name:candidate.name,revision:candidate.revision};
      const visited=new Map<string,ResolvedItem>();
      if(!await closure(pin,visited))continue;
      const item=visited.get(resolver.format(pin))!;
      if(target){
        const match=matches;
        if(![...visited.values()].some(v=>v!==item&&match(v.reference)))continue;
        const exact=resolver.format(pin);
        // A complete authorized direct association list, with inherited uses
        // clearly distinguished. No snippet claims independent write permission.
        const direct=[...item.contexts,...item.rules].some(match);
        const lines=["## Used by: "+exact];
        if(direct&&pin.kind!=="rule"){
          lines.push("","```markdown","# Collection: "+pin.collection,"","## "+(pin.kind==="section"?"Section":"Context")+": "+pin.name+"@"+pin.revision);
          if(pin.kind==="section")lines.push("Contexts: "+item.contexts.map(p=>resolver.format(p)).join(", "));
          lines.push("Rules: "+(item.rules.map(p=>resolver.format(p)).join(", ")||"none"),"Keep text: true","```");
        }
        const inherited=item.contexts.filter(context=>visited.get(resolver.format(context))?.rules.some(match));
        if(inherited.length)lines.push("","Inherited use through context: "+inherited.map(p=>resolver.format(p)).join(", ")+". Inspect the direct context rule association before editing.");
        else if(!direct)lines.push("","Inspect the exact referenced knowledge before editing.");
        blocks.push(lines.join("\n"));
      }else{
        const payload=[...item.payload];
        // Locate the match in the original text before normalizing whitespace.
        const offset=query?item.payload.toLowerCase().indexOf(query):-1;
        const start=offset<0?0:Math.max(0,[...item.payload.slice(0,offset)].length-Math.min(32,Math.max(0,160-[...query].length)));
        const excerpt=payload.slice(start,start+160).join("").replace(/[\r\n\t]+/g," ")
          .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/[\\`*_[\]#]/g,m=>"&#"+m.charCodeAt(0)+";");
        let size:string|number="unknown";
        if(this.#source.snapshot){
          if(!snapshots.has(pin.collection))snapshots.set(pin.collection,await this.#source.snapshot(pin.collection));
          const snapshot=snapshots.get(pin.collection);
          if(snapshot)size=new TextEncoder().encode(renderer.renderSelection(snapshot,[pin],visited)).length;
        }
        blocks.push("## Result: "+reference+"\nRevision: "+pin.revision+"\nBytes: "+size+(excerpt?"\n\n"+excerpt:""));
      }
    }
    const output=[heading,...(blocks.length?blocks:["No results."]),...(more&&position?["Next: "+this.#cursors.issue(principal,filters,position)]:[])].join("\n\n")+"\n";
    if(new TextEncoder().encode(output).length>65536)throw new KnowledgeFailure("RESOURCE_LIMIT","Search response exceeds limit.");
    return output;
  }
}
