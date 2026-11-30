import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import type { KnowledgeDatabase, KnowledgeTransaction, TransactionMode, SqlRow, SqlValue } from "./KnowledgeTransaction.ts";

type Result = {rows:readonly SqlRow[];rowsAffected:number};
type RemoteTransaction = {
  execute(statement:{sql:string;args:SqlValue[]}):Promise<Result>;
  commit():Promise<void>;
  rollback():Promise<void>;
  close():void|Promise<void>;
};
type RemoteClient = {transaction(mode:TransactionMode):Promise<RemoteTransaction>};

/** Adapter for the official client's interactive transaction API.
 * Client construction is deployment-specific and must use the selected engine's SDK.
 */
export class TursoKnowledgeDatabase implements KnowledgeDatabase {
  readonly #client:RemoteClient;
  #active=false;
  #unhealthy=false;
  constructor(client:RemoteClient){
    if(typeof client?.transaction!=="function")throw new Error("Turso transaction client required.");
    this.#client=client;
  }

  async transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>,signal?:AbortSignal,mode:TransactionMode="write"):Promise<T>{
    if(mode!=="read"&&mode!=="write")throw new Error("Invalid transaction mode.");
    signal?.throwIfAborted();
    if(this.#unhealthy||this.#active)throw new Error("Database transaction unavailable.");
    this.#active=true;
    let remote:RemoteTransaction|undefined;
    let open=false,committing=false,failed=false;
    let pending:Promise<unknown>|undefined;
    try{
      remote=await this.#client.transaction(mode);
      open=true;
      signal?.throwIfAborted();
      const execute=async(sql:string,args:readonly SqlValue[]=[])=>{
        if(!open || pending || failed){failed=true;throw new Error("Transaction unavailable.");}
        try{
          signal?.throwIfAborted();
          const task=remote!.execute({sql,args:[...args]});
          pending=task;
          const result=await task;
          signal?.throwIfAborted();
          return result;
        }catch(error){failed=true;throw error;}finally{pending=undefined;}
      };
      // Read sessions use a database-scoped restricted credential; no mutation
      // is permitted, and foreign-key enforcement is mandatory on write sessions.
      if(mode==="write"){
        const foreignKeys=await execute("PRAGMA foreign_keys");
        if(foreignKeys.rows.length!==1 || foreignKeys.rows[0]?.foreign_keys!==1)throw new Error("Foreign key enforcement required.");
      }
      const tx:KnowledgeTransaction={
        query:async(sql,args)=> (await execute(sql,args)).rows,
        execute:async(sql,args)=> {
          if(mode==="read"){failed=true;throw new Error("Read-only transaction.");}
          return (await execute(sql,args)).rowsAffected;
        }
      };
      const result=await work(tx);
      if(pending||failed)throw new Error("Failed or unsettled transaction operation.");
      signal?.throwIfAborted();
      open=false;committing=true;
      await remote.commit();
      return result;
    }catch(error){
      open=false;
      if(pending)await Promise.allSettled([pending]);
      let rolledBack=false;
      if(remote) {
        try{await remote.rollback();rolledBack=true;}catch{this.#unhealthy=true;}
      }
      // A rejected acquisition may have created a server-side transaction without
      // returning its handle. Do not admit another transaction on an uncertain client.
      if(!remote&&error instanceof KnowledgeFailure&&error.code==="RESOURCE_LIMIT")throw error;
      if(!remote||committing)this.#unhealthy=true;
      if(!committing&&rolledBack&&(error instanceof KnowledgeFailure||error instanceof DOMException&&(error.name==="AbortError"||error.name==="TimeoutError")))throw error;
      if(committing&&mode==="write")throw new KnowledgeFailure("UNAVAILABLE","Database publication outcome uncertain; verify current knowledge before retrying.");
      throw new Error("Database transaction unavailable.");
    }finally{
      open=false;
      try{await remote?.close();}catch{this.#unhealthy=true;}
      finally{this.#active=false;}
    }
  }
}
