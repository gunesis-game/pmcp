import { Session } from "@tursodatabase/serverless";
import type { SqlValue, SqlRow, TransactionMode } from "./KnowledgeTransaction.ts";

type Options={url:string;authToken:string;defaultQueryTimeout:number};
type NativeSession={
  readonly inTransaction:boolean;
  sequence(sql:string):Promise<void>;
  execute(sql:string,args:SqlValue[]):Promise<{rows:readonly SqlRow[];rowsAffected:number}>;
  close():Promise<void>;
};

/** Native Turso Cloud sessions, one session per interactive transaction. */
export class TursoSessionClient {
  readonly #options:Options;
  readonly #session:(options:Options)=>NativeSession;
  constructor(config:{url:string;authToken:string},timeout=5000,session:(options:Options)=>NativeSession=options=>new Session(options)){
    const url=new URL(config.url);
    if(!["https:","libsql:","turso:"].includes(url.protocol)||url.username||url.password||url.search||url.hash||!url.hostname||!config.authToken)throw new Error("Remote Turso configuration required.");
    if(!Number.isSafeInteger(timeout)||timeout<1||timeout>30000)throw new Error("Invalid Turso query timeout.");
    this.#options={url:config.url,authToken:config.authToken,defaultQueryTimeout:timeout};
    this.#session=session;
  }

  // The SDK's close request has no AbortSignal. Bound the wait, not the
  // remote request: a timeout is a permanent adapter failure, never permission
  // to reuse a potentially live session.
  async #close(session:NativeSession):Promise<void>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      await Promise.race([
        Promise.resolve().then(()=>session.close()),
        new Promise<never>((_resolve,reject)=>{
          timer=setTimeout(()=>reject(new Error("Remote session cleanup deadline exceeded.")),this.#options.defaultQueryTimeout);
        })
      ]);
    }finally{if(timer!==undefined)clearTimeout(timer);}
  }

  async transaction(mode:TransactionMode){
    if(mode!=="read"&&mode!=="write")throw new Error("Invalid transaction mode.");
    const session=this.#session({...this.#options});
    try{
      await session.sequence("PRAGMA foreign_keys=ON");
      if(mode==="read"){
        await session.sequence("PRAGMA query_only=ON");
        const result=await session.execute("PRAGMA query_only",[]);
        if(result.rows.length!==1||result.rows[0]?.query_only!==1)throw new Error("Read-only enforcement required.");
      }
      await session.sequence(mode==="write"?"BEGIN IMMEDIATE":"BEGIN");
      if(!session.inTransaction)throw new Error("Remote transaction unavailable.");
      const active=()=>{if(!session.inTransaction)throw new Error("Remote transaction lost.");};
      return {
        execute:async(statement:{sql:string;args:SqlValue[]})=>{
          active();
          const result=await session.execute(statement.sql,statement.args);
          active();
          return result;
        },
        commit:async()=>{active();await session.sequence("COMMIT");if(session.inTransaction)throw new Error("Remote commit incomplete.");},
        rollback:async()=>{active();await session.sequence("ROLLBACK");if(session.inTransaction)throw new Error("Remote rollback incomplete.");},
        close:async()=>{await this.#close(session);}
      };
    }catch{
      try{await this.#close(session);}catch{}
      throw new Error("Remote transaction acquisition failed.");
    }
  }
}
