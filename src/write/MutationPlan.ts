import type { Pin, ResolvedItem } from "../knowledge/Reference.ts";

export interface CollectionSnapshot {
  readonly name:string;
  readonly revision:string;
  readonly sections:readonly Pin[];
  readonly contexts:readonly Pin[];
  readonly rules:readonly Pin[];
}
export interface DefinitionFork {
  readonly previous:Pin;
  readonly current:Pin;
  readonly updated:readonly Pin[];
  readonly retained:readonly Pin[];
  readonly retainedCount:number;
  readonly updatedCount:number;
  readonly suggestions:readonly string[];
}
export interface MutationPlan {
  readonly previousRevision?:string;
  readonly snapshot:CollectionSnapshot;
  readonly additions:readonly ResolvedItem[];
  readonly removed:readonly Pin[];
  readonly unchanged:boolean;
  readonly forks?:readonly DefinitionFork[];
}

export type WriteReceipt={collection:string;revision:string;unchanged:boolean;changed:readonly (Pin&{bytes:number})[];removed:readonly Pin[];forks:readonly DefinitionFork[]};
