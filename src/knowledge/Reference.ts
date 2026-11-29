export type Kind = "section" | "context" | "rule";
export interface Reference {
  readonly collection: string;
  readonly kind: Kind;
  readonly name: string;
  readonly revision?: string;
}
export type Pin = Reference & {readonly revision: string};
export interface ResolvedItem {
  readonly reference: Pin;
  readonly payload: string;
  readonly contexts: readonly Pin[];
  readonly rules: readonly Pin[];
  readonly schemaJson?: string;
}

/** Canonical public item identity, with an optional exact revision. */
export class ReferenceFormat {
  static parseQualified(value:string):Reference|undefined {
    const match=/^([a-z0-9]+(?:-[a-z0-9]+)*)#(section|context|rule)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:@([A-Za-z0-9_-]+))?$/.exec(value);
    if(!match)return undefined;
    return {collection:match[1]!,kind:match[2] as Kind,name:match[3]!,...(match[4]?{revision:match[4]}:{})};
  }
  static format(reference:Reference):string {
    return reference.collection+"#"+reference.kind+"/"+reference.name+(reference.revision?"@"+reference.revision:"");
  }
}

export interface CollectionSnapshot {
  readonly name:string;
  readonly revision:string;
  readonly sections:readonly Pin[];
  readonly contexts:readonly Pin[];
  readonly rules:readonly Pin[];
}
