import { KnowledgeFailure } from "./KnowledgeFailure.ts";
import { ReferenceFormat, type Kind, type Reference, type Pin, type ResolvedItem } from "./Reference.ts";

const name = "[a-z0-9]+(?:-[a-z0-9]+)*";
const revision = "[A-Za-z0-9_-]+";
const local = new RegExp("^("+name+")(?:@("+revision+"))?$");

type Lookup = {
  // Lookup runs against one trusted transaction snapshot.
  lookup: (reference:Reference)=>Promise<ResolvedItem|undefined>;
};
type Submitted = { readonly reference: Pin; readonly unchangedStale?: boolean };

/** Resolve exact public identities, never internal shared IDs. */
export class ReferenceResolver {
  readonly #source: Lookup;
  constructor(source:Lookup) {
    if (typeof source?.lookup!=="function") throw new Error("Reference lookup is required.");
    this.#source=source;
  }

  parse(value:string, collection:string, kind:Kind):Reference {
    if (typeof value!=="string" || value.length>1024 || !new RegExp("^"+name+"$").test(collection) ||
        !["section","context","rule"].includes(kind)) throw new KnowledgeFailure("VALIDATION_FAILED","Invalid reference.");
    const qualified=ReferenceFormat.parseQualified(value);
    if (qualified) {
      if (qualified.kind!==kind || (!qualified.revision && qualified.collection!==collection)) throw new KnowledgeFailure("VALIDATION_FAILED","Invalid reference kind or missing external pin.");
      return qualified;
    }
    const match=local.exec(value);
    if (!match || (kind==="rule" && match[1]==="none")) throw new KnowledgeFailure("VALIDATION_FAILED","Invalid local reference.");
    return {collection,kind,name:match[1]!,...(match[2]?{revision:match[2]}:{})};
  }

  format(reference:Reference):string {
    return ReferenceFormat.format(reference);
  }

  async resolve(reference:Reference):Promise<ResolvedItem> {
    const result=await this.#source.lookup(reference);
    if (!result || !result.reference.revision || result.reference.collection!==reference.collection ||
        result.reference.kind!==reference.kind || result.reference.name!==reference.name ||
        (reference.revision!==undefined && result.reference.revision!==reference.revision)) {
      throw new KnowledgeFailure("NOT_FOUND","Referenced knowledge unavailable.");
    }
    return result;
  }

  async associations(config:{
    collection:string;kind:"context"|"rule";explicit?:string;
    previous?:readonly Pin[];defaults?:string;
    submitted?:ReadonlyMap<string,Submitted>;
  }):Promise<readonly Pin[]> {
    // Omission on a revisioned item preserves the exact former association list.
    if (config.explicit===undefined && config.previous!==undefined) {
      for (const pin of config.previous) await this.resolve(pin);
      return config.previous.map(pin=>({...pin}));
    }
    const value=config.explicit??config.defaults;
    if (value===undefined || (config.kind==="rule" && value==="none")) {
      if(config.kind==="context") throw new KnowledgeFailure("VALIDATION_FAILED","Section requires at least one context.");
      return [];
    }
    const values=value.split(",").map(v=>v.trim());
    if(values.length>128) throw new KnowledgeFailure("RESOURCE_LIMIT","Association limit exceeded.");
    const result:Pin[]=[];
    const seen=new Set<string>();
    for(const [index,raw] of values.entries()) {
      const reference=this.parse(raw,config.collection,config.kind);
      let pin:Pin;
      const key=ReferenceFormat.format({...reference,revision:undefined});
      const previous=config.previous?.filter(p=>ReferenceFormat.format({...p,revision:undefined})===key)??[];
      const submitted=reference.revision===undefined && reference.collection===config.collection?config.submitted?.get(key):undefined;
      if(submitted) {
        if(ReferenceFormat.format({...submitted.reference,revision:undefined})!==key || !submitted.reference.revision) throw new Error("Invalid submitted definition.");
        pin=submitted.reference;
        if(submitted.unchangedStale && !previous.some(p=>ReferenceFormat.format(p)===ReferenceFormat.format(pin))) {
          throw new KnowledgeFailure("CONFLICT","Explicit historical reference required: "+ReferenceFormat.format(pin));
        }
        // Submitted pins are transaction-planned definitions, not yet stored.
        // The planner validates publication and dependencies.
      } else {
        pin=(await this.resolve(reference)).reference;
        if(reference.revision===undefined && previous.some(p=>p.revision!==pin.revision)) {
          const label=config.kind==="context"?"Contexts: ":"Rules: ";
          const choice=(replacement:string)=>label+values.map((value,i)=>i===index?replacement:value).join(", ");
          const prior=previous.map(p=>ReferenceFormat.format(p));
          const adopt=choice(ReferenceFormat.format(pin));
          // Preserve every other submitted entry, including forward definitions.
          // Other unpinned entries may still require independent resolution.
          const alternatives=prior.length===1
            ?"Retain: "+choice(prior[0]!)+"\nAdopt: "+adopt
            :"Multiple former revisions; choose an exact former pin or the current pin.";
          const detail="Choose exact reference: "+prior.join(", ")+" or "+ReferenceFormat.format(pin)+".";
          const feedback=detail+"\n"+alternatives+"\nOther submitted entries are unchanged; review any remaining unpinned references.";
          throw new KnowledgeFailure("CONFLICT",new TextEncoder().encode(feedback).length<=4096?feedback:"Association revision conflict. Retrieve the current item and its complete association list before retrying.");
        }
      }
      const exact=ReferenceFormat.format(pin);
      if(seen.has(exact)) throw new KnowledgeFailure("VALIDATION_FAILED","Duplicate association.");
      seen.add(exact);result.push({...pin});
    }
    return result;
  }
}
