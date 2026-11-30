import { AsyncLocalStorage } from "node:async_hooks";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";

/** Request-local conservative SDK operation allowance, not a billing meter.
 * Three slots cover OAuth; each cursor reserves a possible autocommit probe.
 * Transaction control and cleanup are reserved before any session is opened.
 */
export class WorkerOutboundBudget {
  readonly #context=new AsyncLocalStorage<{remaining:number}>();
  run<T>(work:()=>Promise<T>):Promise<T>{
    return this.#context.run({remaining:47},work);
  }
  reserve(count:number):void{
    const state=this.#context.getStore();
    if(!state||!Number.isSafeInteger(count)||count<1||count>state.remaining)
      throw new KnowledgeFailure("RESOURCE_LIMIT","Worker outbound operation allowance exhausted.");
    state.remaining-=count;
  }
}
