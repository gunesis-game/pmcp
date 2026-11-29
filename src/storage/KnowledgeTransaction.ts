export type SqlValue = string | number | null;
export type SqlRow = Record<string,SqlValue>;
export interface KnowledgeTransaction {
  query(sql:string,args?:readonly SqlValue[]):Promise<readonly SqlRow[]>;
  /** Optional trusted maximum direct affected rows for pre-dispatch admission. */
  execute(sql:string,args?:readonly SqlValue[],maxAffectedRows?:number):Promise<number>;
}
export type TransactionMode = "read" | "write";
export interface KnowledgeDatabase {
  transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>,signal?:AbortSignal,mode?:TransactionMode):Promise<T>;
}
