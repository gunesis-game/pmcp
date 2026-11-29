import type { Kind, Reference, Pin, ResolvedItem } from "./Reference.ts";

const name = "[a-z0-9]+(?:-[a-z0-9]+)*";
const revision = "[A-Za-z0-9_-]+";
const local = new RegExp("^("+name+")(?:@("+revision+"))?$");
const full = new RegExp("^("+name+")#(section|context|rule)/("+name+")(?:@("+revision+"))?$");

type Lookup = {
  // Both callbacks run against the same trusted transaction/snapshot.
  // Permission must be checked before accessing any item or current revision.
  allowsRead: (collection:string)=>Promise<boolean>;
  lookup: (reference:Reference)=>Promise<ResolvedItem|undefined>;
};
type Submitted = { readonly reference: Pin; readonly unchangedStale?: boolean };

/** Resolve exact public identities, never internal shared IDs. */
export class ReferenceResolver {
  readonly #source: Lookup;
  constructor(source:Lookup) {
    if (typeof source?.allowsRead!=="function" || typeof source.lookup!=="function") throw new Error("Authorized reference lookup is required.");
    this.#source=source;
  }

  parse(value:string, collection:string, kind:Kind):Reference {
    if (typeof value!=="string" || value.length>1024 || !new RegExp("^"+name+"$").test(collection) ||
        !["section","context","rule"].includes(kind)) throw new Error("Invalid reference.");
    const qualified=full.exec(value);
    if (qualified) {
      if (qualified[2]!==kind || (!qualified[4] && qualified[1]!==collection)) throw new Error("Invalid reference kind or missing external pin.");
      return {collection:qualified[1]!,kind,name:qualified[3]!,...(qualified[4]?{revision:qualified[4]}:{})};
    }
    const match=local.exec(value);
    if (!match || (kind==="rule" && match[1]==="none")) throw new Error("Invalid local reference.");
    return {collection,kind,name:match[1]!,...(match[2]?{revision:match[2]}:{})};
  }

  format(reference:Reference):string {
    return reference.collection+"#"+reference.kind+"/"+reference.name+(reference.revision?"@"+reference.revision:"");
  }

  async resolve(reference:Reference):Promise<ResolvedItem> {
    // All callers must provide a trusted transaction-bound authorization callback.
    if (await this.#source.allowsRead(reference.collection)!==true) throw new Error("Referenced knowledge unavailable.");
    const result=await this.#source.lookup(reference);
    if (!result || !result.reference.revision || result.reference.collection!==reference.collection ||
        result.reference.kind!==reference.kind || result.reference.name!==reference.name ||
        (reference.revision!==undefined && result.reference.revision!==reference.revision)) {
      throw new Error("Referenced knowledge unavailable.");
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
      if(config.kind==="context") throw new Error("Section requires at least one context.");
      return [];
    }
    const values=value.split(",").map(v=>v.trim());
    if(values.length>128) throw new Error("Association limit exceeded.");
    const result:Pin[]=[];
    const seen=new Set<string>();
    for(const raw of values) {
      const reference=this.parse(raw,config.collection,config.kind);
      let pin:Pin;
      const key=this.format({...reference,revision:undefined});
      const previous=config.previous?.filter(p=>this.format({...p,revision:undefined})===key)??[];
      const submitted=reference.revision===undefined && reference.collection===config.collection?config.submitted?.get(key):undefined;
      if(submitted) {
        if(this.format({...submitted.reference,revision:undefined})!==key || !submitted.reference.revision) throw new Error("Invalid submitted definition.");
        pin=submitted.reference;
        if(submitted.unchangedStale && !previous.some(p=>this.format(p)===this.format(pin))) {
          throw new Error("CONFLICT: Explicit historical reference required: "+this.format(pin));
        }
        // Submitted pins are transaction-planned definitions, not yet stored.
        // The planner must authorize their publication and validate their dependencies.
        if(await this.#source.allowsRead(pin.collection)!==true) throw new Error("Referenced knowledge unavailable.");
      } else {
        pin=(await this.resolve(reference)).reference;
        if(reference.revision===undefined && previous.some(p=>p.revision!==pin.revision)) {
          throw new Error("CONFLICT: Choose exact reference: "+previous.map(p=>this.format(p)).join(", ")+" or "+this.format(pin));
        }
      }
      const exact=this.format(pin);
      if(seen.has(exact)) throw new Error("Duplicate association.");
      seen.add(exact);result.push({...pin});
    }
    return result;
  }
}
