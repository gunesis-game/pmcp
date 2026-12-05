import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {SqliteKnowledgeDatabase} from "../../src/storage/SqliteKnowledgeDatabase.ts";

const schema=readFileSync(new URL("../../src/storage/knowledge-v1.sql",import.meta.url),"utf8");

// Each caller owns the returned database and closes it after its test.
export function knowledgeDatabase(){
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(schema);
    return {db,adapter:new SqliteKnowledgeDatabase(db)};
  }catch(error){
    db.close();
    throw error;
  }
}
