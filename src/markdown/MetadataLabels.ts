/** Shared lexical metadata policy and canonical label order. */
export class MetadataLabels {
  static readonly #allowed = {
    collection:["selection","contexts"],
    section:["contexts","rules","same text as","keep text","already held","reuse"],
    context:["rules","same text as","keep text","already held"],
    rule:["schema","severity","condition","already held"],
    dependencies:[]
  } as const;
  static forKind(kind:"collection"|"section"|"context"|"rule"|"dependencies"):readonly string[]{
    return [...MetadataLabels.#allowed[kind]];
  }
  static known(label:string):boolean{
    return Object.values(MetadataLabels.#allowed).some(labels=>(labels as readonly string[]).includes(label));
  }
  static display(label:string):string{
    return label[0]!.toUpperCase()+label.slice(1);
  }
}
