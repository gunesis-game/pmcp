import { BundledKnowledgeSchema } from "./BundledKnowledgeSchema.ts";
import { SchemaSql } from "./SchemaSql.ts";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

/** Empty-database initialization and strict startup schema verification, never caller-supplied SQL. */
export class KnowledgeSchema {
  async initialize(database:KnowledgeDatabase,signal?:AbortSignal):Promise<void>{
    return this.#check(database,true,signal);
  }

  async verifyExisting(database:KnowledgeDatabase,signal?:AbortSignal):Promise<void>{
    return this.#check(database,false,signal);
  }

  async #check(database:KnowledgeDatabase,initialize:boolean,signal?:AbortSignal):Promise<void>{
    // Version 1 contains only CREATE TABLE/INDEX statements, without embedded
    // semicolons or triggers. Reject unexpected grammar rather than guessing.
    const source=BundledKnowledgeSchema.source;
    const statements=source.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean);
    const expected=statements.map(sql=>{
      const match=/^CREATE (TABLE|INDEX) ([a-z_][a-z0-9_]*)\s*\(/.exec(sql)
        ?? /^CREATE (INDEX) ([a-z_][a-z0-9_]*) ON /.exec(sql);
      if(!match)throw new Error("Unexpected bundled schema statement.");
      const tokens=SchemaSql.tokens(sql);
      if(!tokens)throw new Error("Unexpected bundled schema tokens.");
      return JSON.stringify([match[1]!.toLowerCase(),match[2],tokens]);
    }).sort();
    await database.transaction(async tx=>{
      const objects=async()=>{
        const rows=await tx.query("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL OR name NOT GLOB 'sqlite_autoindex_*' ORDER BY type,name LIMIT 128");
        // Turso exposes its MVCC bookkeeping table in sqlite_schema. Only the
        // observed exact provider definition is outside the application contract.
        return rows.filter(row=>!(row.type==="table"&&row.name==="__turso_internal_mvcc_meta"&&
          row.sql==="CREATE TABLE __turso_internal_mvcc_meta (k TEXT, v INTEGER NOT NULL)"))
          .map(row=>JSON.stringify([row.type,row.name,SchemaSql.tokens(row.sql)])).sort();
      };
      const existing=await objects();
      if(!existing.length){
        if(!initialize)throw new Error("Existing knowledge schema required.");
        for(const sql of statements){
          signal?.throwIfAborted();
          await tx.execute(sql);
        }
        await tx.execute("INSERT INTO pmcp_schema(version) VALUES (1)");
      }else if(!existing.some(object=>JSON.parse(object)[1]==="pmcp_schema")){
        throw new Error("Refusing to initialize a nonempty unversioned database.");
      }
      const actual=existing.length?existing:await objects();
      if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error("Database schema structure differs from the bundled definition. Startup refused.");
      const version=await tx.query("SELECT version FROM pmcp_schema LIMIT 2");
      if(version.length!==1||version[0]?.version!==1)throw new Error("Unsupported database schema version.");
      signal?.throwIfAborted();
    },signal,initialize?"write":"read");
  }
}
