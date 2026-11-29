import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { TransactionMode } from "./KnowledgeTransaction.ts";

export type ConsumptionLimits={transactions:number;statements:number;returnedRows:number;affectedRows:number;bytes:number};

/** Shared process-lifetime application accounting; not a provider usage meter. */
export class DatabaseConsumptionBudget {
  readonly #limits:ConsumptionLimits;
  readonly #used:ConsumptionLimits={transactions:0,statements:0,returnedRows:0,affectedRows:0,bytes:0};
  constructor(limits:ConsumptionLimits={transactions:2000,statements:100000,returnedRows:250000,affectedRows:10000,bytes:67108864}){
    for(const key of Object.keys(this.#used) as (keyof ConsumptionLimits)[]){
      const value=limits[key];
      if(!Number.isSafeInteger(value)||value<1||value>Number.MAX_SAFE_INTEGER/2)throw new Error("Invalid aggregate database budget.");
    }
    this.#limits={...limits};
  }
  #denied():never{throw new KnowledgeFailure("RESOURCE_LIMIT","Aggregate database budget exhausted. Contact the operator; do not retry automatically.");}
  #check(write:boolean){
    if(this.#used.statements>=this.#limits.statements||this.#used.returnedRows>=this.#limits.returnedRows||
       this.#used.bytes>=this.#limits.bytes||(write&&this.#used.affectedRows>=this.#limits.affectedRows))this.#denied();
  }
  begin(mode:TransactionMode){
    this.#check(mode==="write");
    if(this.#used.transactions>=this.#limits.transactions)this.#denied();
    this.#used.transactions++;
  }
  statement(bytes:number,write:boolean){
    this.#check(write);
    if(!Number.isSafeInteger(bytes)||bytes<0||bytes>this.#limits.bytes-this.#used.bytes)this.#denied();
    this.#used.statements++;this.#used.bytes+=bytes;
  }
  admitWrite(maxAffectedRows:number){
    this.#check(true);
    if(!Number.isSafeInteger(maxAffectedRows)||maxAffectedRows<1)throw new Error("Invalid write row bound.");
    if(maxAffectedRows>this.#limits.affectedRows-this.#used.affectedRows)this.#denied();
  }
  result(returnedRows:number,affectedRows:number,bytes:number){
    const entries=[["returnedRows",returnedRows],["affectedRows",affectedRows],["bytes",bytes]] as const;
    for(const [key,value] of entries){
      if(!Number.isSafeInteger(value)||value<0)throw new Error("Invalid database consumption result.");
    }
    // Charge even a result that crosses a limit or is subsequently rolled back.
    // Saturation preserves exhaustion without risking numeric overflow.
    for(const [key,value] of entries){
      this.#used[key]+=Math.min(value,this.#limits[key]+1-this.#used[key]);
    }
    // A write-only overrun must not poison later read-only result accounting.
    if(entries.some(([key,value])=>value>0&&this.#used[key]>this.#limits[key]))this.#denied();
  }
}
