import { CollectionWriter } from "../markdown/CollectionWriter.ts";
import type { CollectionSnapshot } from "../write/MutationPlan.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import defaultSchema from "../../schemas/default-rule-v1.schema.json" with {type:"json"};
import { ReferenceFormat, type Pin, type ResolvedItem } from "./Reference.ts";
type Document=Parameters<CollectionWriter["write"]>[0];

/** Render canonical knowledge selections independently of retrieval. */
export class SelectionRenderer {
  readonly #writer=new CollectionWriter();
  readonly #defaultSchema=new StrictJson().encode(defaultSchema);
  renderSelection(s:CollectionSnapshot,roots:readonly Pin[],items:ReadonlyMap<string,ResolvedItem>,all=false,known:ReadonlySet<string>=new Set()):string{
    const format=ReferenceFormat.format;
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

}
