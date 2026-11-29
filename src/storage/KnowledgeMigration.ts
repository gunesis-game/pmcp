import { readFileSync } from "node:fs";
import type { KnowledgeDatabase } from "./KnowledgeTransaction.ts";

/** Explicit startup migration for the bundled schema, never caller-supplied SQL. */
export class KnowledgeMigration {
  async initialize(database:KnowledgeDatabase,signal?:AbortSignal):Promise<void>{
    // Version 1 contains only CREATE TABLE/INDEX statements, without embedded
    // semicolons or triggers. Reject unexpected grammar rather than guessing.
    const source=readFileSync(new URL("./knowledge-v1.sql",import.meta.url),"utf8");
    const statements=source.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean);
    const expected=statements.map(sql=>{
      const match=/^CREATE (TABLE|INDEX) ([a-z_][a-z0-9_]*)\s*\(/.exec(sql)
        ?? /^CREATE (INDEX) ([a-z_][a-z0-9_]*) ON /.exec(sql);
      if(!match)throw new Error("Unexpected bundled migration statement.");
      return match[1]!.toLowerCase()+":"+match[2];
    }).sort();
    await database.transaction(async tx=>{
      const version=await tx.query("PRAGMA user_version");
      if(version.length!==1)throw new Error("Database schema version unavailable.");
      const current=version[0]?.user_version;
      if(current!==0&&current!==1)throw new Error("Unsupported database schema version.");
      const objects=async()=>{
        const rows=await tx.query("SELECT type,name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name LIMIT 128");
        return rows.map(row=>String(row.type)+":"+String(row.name)).sort();
      };
      const existing=await objects();
      if(current===0){
        if(existing.length)throw new Error("Refusing to initialize a nonempty unversioned database.");
        for(const sql of statements){
          signal?.throwIfAborted();
          await tx.execute(sql);
        }
        await tx.execute("PRAGMA user_version=1");
        const updated=await tx.query("PRAGMA user_version");
        if(updated.length!==1||updated[0]?.user_version!==1)throw new Error("Database schema version not persisted.");
      }
      const actual=current===0?await objects():existing;
      if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error("Unexpected database schema objects.");
      signal?.throwIfAborted();
    },signal,"write");
  }
}
