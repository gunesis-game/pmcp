import { DatabaseSync } from "node:sqlite";
import type { KnowledgeDatabase, KnowledgeTransaction, SqlValue, SqlRow } from "./KnowledgeTransaction.ts";

/** Local integration-test adapter, not a production fallback for Turso. */
export class SqliteKnowledgeDatabase implements KnowledgeDatabase {
  readonly #db:DatabaseSync;
  #active=false;
  constructor(db:DatabaseSync) {
    this.#db=db;
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=50; PRAGMA trusted_schema=OFF;");
    if(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys!==1)throw new Error("Foreign key enforcement required.");
  }
  async transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>,signal?:AbortSignal):Promise<T> {
    signal?.throwIfAborted();
    if(this.#active)throw new Error("Database transaction already active.");
    this.#active=true;
    let open=false;
    const check=()=>{if(!open)throw new Error("Transaction closed.");signal?.throwIfAborted();};
    try {
      this.#db.exec("BEGIN IMMEDIATE");open=true;
      const transaction:KnowledgeTransaction={
        query:async(sql,args:readonly SqlValue[]=[])=>{check();return this.#db.prepare(sql).all(...args) as SqlRow[];},
        execute:async(sql,args:readonly SqlValue[]=[])=>{check();return Number(this.#db.prepare(sql).run(...args).changes);}
      };
      const result=await work(transaction);
      signal?.throwIfAborted();
      this.#db.exec("COMMIT");open=false;
      return result;
    } catch(error) {
      if(this.#db.isTransaction)this.#db.exec("ROLLBACK");
      throw error;
    } finally {open=false;this.#active=false;}
  }
}
