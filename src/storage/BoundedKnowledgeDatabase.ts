import { DatabaseConsumptionBudget } from "./DatabaseConsumptionBudget.ts";
import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { KnowledgeDatabase, KnowledgeTransaction, TransactionMode, SqlValue } from "./KnowledgeTransaction.ts";

/** Conservative operation-local resource admission; not provider billing accounting. */
export class BoundedKnowledgeDatabase implements KnowledgeDatabase {
  readonly #database:KnowledgeDatabase;
  readonly #aggregate:DatabaseConsumptionBudget;
  #active=false;
  readonly #limits:{statements:number;returnedRows:number;affectedRows:number;bytes:number};
  constructor(database:KnowledgeDatabase,limits={statements:1024,returnedRows:8192,affectedRows:4096,bytes:4194304},aggregate=new DatabaseConsumptionBudget()){
    this.#aggregate=aggregate;
    for(const key of ["statements","returnedRows","affectedRows","bytes"] as const){
      const value=limits[key];
      if(!Number.isSafeInteger(value)||value<1)throw new Error("Invalid database budget.");
    }
    this.#database=database;this.#limits={...limits};
  }

  async transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>,signal?:AbortSignal,mode:TransactionMode="write"):Promise<T>{
    if(mode!=="read"&&mode!=="write")throw new Error("Invalid transaction mode.");
    signal?.throwIfAborted();
    if(this.#active)throw new KnowledgeFailure("UNAVAILABLE","Database transaction unavailable: another operation is active. Retry after it settles.");
    this.#active=true;
    try{
      this.#aggregate.begin(mode);
      return await this.#database.transaction(async tx=>{
      let statements=0,returned=0,affected=0,bytes=0,failed=false,open=true;
      let pending:Promise<unknown>|undefined;
      const size=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).length;
      const check=()=>{
        if(!open||failed||statements>this.#limits.statements||returned>this.#limits.returnedRows||
           affected>this.#limits.affectedRows||bytes>this.#limits.bytes){
          failed=true;throw new KnowledgeFailure("RESOURCE_LIMIT","Database operation budget exceeded.");
        }
      };
      const admit=(sql:string,args:readonly SqlValue[],write:boolean)=>{
        signal?.throwIfAborted();
        const inputBytes=size(sql)+size(args);
        statements++;bytes+=inputBytes;check();
        this.#aggregate.statement(inputBytes,write);
      };
      const run=async<T>(work:()=>Promise<T>):Promise<T>=>{
        check();
        if(pending){failed=true;throw new KnowledgeFailure("RESOURCE_LIMIT","Parallel database statements are unsupported.");}
        const task=Promise.resolve().then(work);
        pending=task;
        try{return await task;}
        catch(error){failed=true;throw error;}
        finally{pending=undefined;}
      };
      const bounded:KnowledgeTransaction={
        query:(sql,args=[])=>run(async()=>{
          admit(sql,args,false);
          const rows=await tx.query(sql,args);
          const outputBytes=size(rows);
          this.#aggregate.result(rows.length,0,outputBytes);
          signal?.throwIfAborted();
          returned+=rows.length;bytes+=outputBytes;check();return rows;
        }),
        execute:(sql,args=[],maxAffectedRows)=>run(async()=>{
          if(mode==="read"){failed=true;throw new Error("Read-only transaction.");}
          if(affected>=this.#limits.affectedRows){failed=true;throw new KnowledgeFailure("RESOURCE_LIMIT","Database write budget exceeded.");}
          if(maxAffectedRows!==undefined){
            if(!Number.isSafeInteger(maxAffectedRows)||maxAffectedRows<1)throw new Error("Invalid write row bound.");
            if(maxAffectedRows>this.#limits.affectedRows-affected)throw new KnowledgeFailure("RESOURCE_LIMIT","Database write budget exceeded.");
            this.#aggregate.admitWrite(maxAffectedRows);
          }
          admit(sql,args,true);
          const changes=await tx.execute(sql,args,maxAffectedRows);
          if(!Number.isSafeInteger(changes)||changes<0){failed=true;throw new Error("Invalid database write result.");}
          this.#aggregate.result(0,changes,0);
          signal?.throwIfAborted();
          affected+=changes;check();
          if(maxAffectedRows!==undefined&&changes>maxAffectedRows)throw new Error("Database write exceeded declared row bound.");
          return changes;
        })
      };
      try{
        const result=await work(bounded);
        if(pending){failed=true;throw new KnowledgeFailure("RESOURCE_LIMIT","Unsettled database statement.");}
        signal?.throwIfAborted();check();return result;
      }finally{
        open=false;
        if(pending)await Promise.allSettled([pending]);
      }
      },signal,mode);
    }finally{this.#active=false;}
  }
}
