import assert from "node:assert/strict";
import {test} from "node:test";
import {KnowledgeRows} from "../src/storage/KnowledgeRows.ts";

test("oversized stored collection membership is a resource limit",async()=>{
  const rows=new KnowledgeRows({query:async sql=>{
    if(sql.includes("collection_heads"))return [{revision:"r1"}];
    assert.match(sql,/LIMIT 4097/);
    return Array.from({length:4097},(_,i)=>({name:"item-"+i,revision:"r1"}));
  }});
  await assert.rejects(rows.snapshot("auth"),{code:"RESOURCE_LIMIT",problem:"Collection membership limit exceeded."});
});

test("oversized stored dependency associations are a resource limit",async()=>{
  const rows=new KnowledgeRows({query:async sql=>{
    if(sql.includes(" AS payload"))return [{payload:"text"}];
    assert.match(sql,/LIMIT 129/);
    return Array.from({length:129},(_,i)=>({target_collection:"auth",target_name:"item-"+i,target_revision:"r1"}));
  }});
  await assert.rejects(rows.lookup({collection:"auth",kind:"context",name:"oauth",revision:"r1"}),{code:"RESOURCE_LIMIT",problem:"Stored association limit exceeded."});
});
