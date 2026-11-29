import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { KnowledgeDatabase, KnowledgeTransaction, SqlRow, SqlValue } from "./KnowledgeTransaction.ts";

type Result = {rows:readonly SqlRow[];rowsAffected:number};
type RemoteTransaction = {
  execute(statement:{sql:string;args:SqlValue[]}):Promise<Result>;
  commit():Promise<void>;
  rollback():Promise<void>;
  close():void|Promise<void>;
};
type RemoteClient = {transaction(mode:"write"):Promise<RemoteTransaction>};

/** Adapter for the official client's interactive write transaction API.
 * Client construction is deployment-specific and must use the selected engine's SDK.
 */
export class TursoKnowledgeDatabase implements KnowledgeDatabase {
  readonly #client:RemoteClient;
  #active=false;
  constructor(client:RemoteClient){
    if(typeof client?.transaction!=="function")throw new Error("Turso transaction client required.");
    this.#client=client;
  }

  async transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>):Promise<T>{
    if(this.#active)throw new Error("Database transaction already active.");
    this.#active=true;
    let remote:RemoteTransaction|undefined;
    let open=false,committing=false;
    let pending:Promise<unknown>|undefined;
    try{
      remote=await this.#client.transaction("write");
      open=true;
      const execute=async(sql:string,args:readonly SqlValue[]=[])=>{
        if(!open || pending)throw new Error("Transaction unavailable.");
        const task=remote!.execute({sql,args:[...args]});
        pending=task;
        try{return await task;}finally{pending=undefined;}
      };
      const foreignKeys=await execute("PRAGMA foreign_keys");
      if(foreignKeys.rows.length!==1 || foreignKeys.rows[0]?.foreign_keys!==1)throw new Error("Foreign key enforcement required.");
      const tx:KnowledgeTransaction={
        query:async(sql,args)=> (await execute(sql,args)).rows,
        execute:async(sql,args)=> (await execute(sql,args)).rowsAffected
      };
      const result=await work(tx);
      if(pending)throw new Error("Unsettled transaction operation.");
      open=false;committing=true;
      await remote.commit();
      return result;
    }catch(error){
      open=false;
      if(pending)await Promise.allSettled([pending]);
      let rolledBack=false;
      if(remote) {
        try{await remote.rollback();rolledBack=true;}catch{/* Remote state is uncertain; close below. */}
      }
      if(!committing&&rolledBack&&(error instanceof KnowledgeFailure||error instanceof DOMException&&(error.name==="AbortError"||error.name==="TimeoutError")))throw error;
      throw new Error(committing?"Database publication outcome uncertain; verify current knowledge before retrying.":"Database transaction unavailable.");
    }finally{
      open=false;
      try{await remote?.close();}catch{/* Never replace a successful commit with a cleanup error. */}
      finally{this.#active=false;}
    }
  }
}
