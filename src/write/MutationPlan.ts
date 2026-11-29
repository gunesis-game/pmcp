import type { Pin, ResolvedItem } from "../knowledge/Reference.ts";

export interface CollectionSnapshot {
  readonly name:string;
  readonly revision:string;
  readonly sections:readonly Pin[];
  readonly contexts:readonly Pin[];
  readonly rules:readonly Pin[];
}
export interface MutationPlan {
  readonly previousRevision?:string;
  readonly snapshot:CollectionSnapshot;
  readonly additions:readonly ResolvedItem[];
  readonly removed:readonly Pin[];
  readonly unchanged:boolean;
}
