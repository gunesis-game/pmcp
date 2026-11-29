import { KnowledgeFailure } from "./KnowledgeFailure.ts";
import { randomBytes } from "node:crypto";

export type SearchFilters={query?:string;where_used?:string;kinds?:readonly string[];scope?:readonly string[];limit?:number};
export type SearchPosition={collection:string;kind:string;name:string};
type State={principal:string;filters:SearchFilters;position:SearchPosition;expires:number};

/** Bounded ephemeral continuation state. Never an authorization grant. */
export class SearchCursor {
  readonly #entries=new Map<string,State>();
  readonly #capacity:number;
  readonly #clock:()=>number;
  constructor(capacity=1024,clock=Date.now){
    if(!Number.isSafeInteger(capacity)||capacity<1||capacity>10000)throw new Error("Invalid cursor capacity.");
    this.#capacity=capacity;this.#clock=clock;
  }
  issue(principal:string,filters:SearchFilters,position:SearchPosition):string{
    const now=this.#clock();
    for(const [key,state] of this.#entries)if(state.expires<=now)this.#entries.delete(key);
    if(this.#entries.size>=this.#capacity)throw new KnowledgeFailure("RESOURCE_LIMIT","Search continuation capacity reached.");
    const token=randomBytes(24).toString("base64url");
    this.#entries.set(token,{principal,filters:structuredClone(filters),position:{...position},expires:now+300000});
    return token;
  }
  resume(principal:string,token:string,provided:SearchFilters):{filters:SearchFilters;position:SearchPosition}{
    const state=this.#entries.get(token);
    const invalid=()=>new KnowledgeFailure("INVALID_REQUEST","Invalid or expired cursor. Restart search.");
    if(!state||state.principal!==principal||state.expires<=this.#clock())throw invalid();
    for(const key of ["query","where_used","kinds","scope","limit"] as const){
      const value=provided[key];
      if(value===undefined)continue;
      const original=state.filters[key];
      if(Array.isArray(value)){
        if(!Array.isArray(original)||JSON.stringify([...new Set(value)].sort())!==JSON.stringify([...new Set(original)].sort()))throw invalid();
      }else if(value!==original)throw invalid();
    }
    return {filters:structuredClone(state.filters),position:{...state.position}};
  }
}
