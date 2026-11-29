export type SqlValue = string | number | null;
export type SqlRow = Record<string,SqlValue>;
export interface KnowledgeTransaction {
  query(sql:string,args?:readonly SqlValue[]):Promise<readonly SqlRow[]>;
  execute(sql:string,args?:readonly SqlValue[]):Promise<number>;
}
export interface KnowledgeDatabase {
  transaction<T>(work:(transaction:KnowledgeTransaction)=>Promise<T>,signal?:AbortSignal):Promise<T>;
}
