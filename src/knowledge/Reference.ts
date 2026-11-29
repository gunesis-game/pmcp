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
  static format(reference:Reference):string {
    return reference.collection+"#"+reference.kind+"/"+reference.name+(reference.revision?"@"+reference.revision:"");
  }
}
