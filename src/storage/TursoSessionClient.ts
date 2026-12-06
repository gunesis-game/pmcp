import type { WorkerOutboundBudget } from "../application/WorkerOutboundBudget.ts";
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
  readonly #readToken:string;
  readonly #session:(options:Options)=>NativeSession;
  readonly #outbound?:WorkerOutboundBudget;
  /** Canonical trusted initial endpoint; subsequent routing belongs to the provider protocol. */
  static endpoint(value:string):string{
    try{
      if(typeof value!=="string"||value.length>4096||!/^(?:https|libsql|turso):\/\/[^/?#@\\\s]+\/?$/.test(value))throw new Error();
      const url=new URL(value.replace(/^(libsql|turso):\/\//,"https://"));
      if(url.protocol!=="https:"||!url.hostname||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw new Error();
      return url.origin;
    }catch{throw new Error("Remote Turso HTTPS origin required.");}
  }
  constructor(config:{url:string;authToken:string;readOnlyAuthToken:string},timeout=5000,session:(options:Options)=>NativeSession=options=>new Session(options),outbound?:WorkerOutboundBudget){
    const url=TursoSessionClient.endpoint(config.url);
    if(!config.authToken||!config.readOnlyAuthToken||config.authToken===config.readOnlyAuthToken)throw new Error("Remote Turso configuration required.");
    if(!Number.isSafeInteger(timeout)||timeout<1||timeout>30000)throw new Error("Invalid Turso query timeout.");
    this.#options={url,authToken:config.authToken,defaultQueryTimeout:timeout};
    this.#readToken=config.readOnlyAuthToken;
    // Check the provider-issued credential roles before routing. These local
    // claims are not signature verification; Turso must authenticate each JWT.
    const claims=(token:string)=>{
      try{
        const parts=token.split(".");
        if(parts.length!==3||parts.some(part=>!part||!/^[-_A-Za-z0-9]+$/.test(part)))throw new Error();
        return JSON.parse(Buffer.from(parts[1]!,"base64url").toString("utf8"));
      }catch{throw new Error("Invalid Turso credential format.");}
    };
    // Both credentials must name the same scope: one database (id) or one
    // group (gid), as amended for #24 on 2026-12-06. Which database a group
    // credential reaches is chosen by the configured URL, not the credential.
    const scope=(c:any)=>typeof c?.id==="string"&&c.id&&c.gid===undefined?"id:"+c.id:typeof c?.gid==="string"&&c.gid&&c.id===undefined?"gid:"+c.gid:undefined;
    const write=claims(config.authToken),read=claims(config.readOnlyAuthToken);
    if(write?.a!=="rw"||read?.a!=="ro"||!scope(write)||scope(write)!==scope(read))throw new Error("Distinct same-scope Turso credentials required.");
    this.#session=session;this.#outbound=outbound;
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
    // BEGIN, optional foreign-key setup, COMMIT, possible ROLLBACK, close.
    this.#outbound?.reserve(mode==="write"?5:4);
    const session=this.#session({...this.#options,authToken:mode==="read"?this.#readToken:this.#options.authToken});
    try{
      if(mode==="write")await session.sequence("PRAGMA foreign_keys=ON");
      await session.sequence(mode==="write"?"BEGIN IMMEDIATE":"BEGIN");
      if(!session.inTransaction)throw new Error("Remote transaction unavailable.");
      const active=()=>{if(!session.inTransaction)throw new Error("Remote transaction lost.");};
      return {
        execute:async(statement:{sql:string;args:SqlValue[]})=>{
          active();
          this.#outbound?.reserve(2);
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
